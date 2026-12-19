import { DocumentSource } from '../../ports/content-port.js';

import { storageToText } from './storage-text.js';

/**
 * The real Confluence source, on API v2.
 *
 * v1 `/wiki/rest/api/content/{id}` now answers 410 GoneException to app traffic ("this deprecated
 * endpoint has been removed"), even though it still answers user tokens, so v2 is the only
 * surface an app can rely on.
 *
 * Requests run `.asApp()`: product events carry no user context, so `asUser()` fails with
 * AUTH_TYPE_UNAVAILABLE. Background analysis is the app's own work, and the reader-facing surface
 * never calls Confluence — the macro reads annotations from SQL — so an annotation cannot surface
 * text from a page its reader cannot open.
 *
 * `request` is injected so this is testable without Forge: the default is the only part that
 * touches `@forge/api`, and it is imported lazily because that module only resolves at runtime.
 */
const API = '/wiki/api/v2';

export class ConfluenceSource extends DocumentSource {
  constructor({ request = defaultRequest, userRequest = defaultUserRequest, pageSize = 50 } = {}) {
    super();
    this.request = request;
    this.userRequest = userRequest;
    this.pageSize = pageSize;
    this.spaceKeys = new Map();
    this.spaceIds = new Map();
  }

  /**
   * The spaces the signed-in user can see, for the settings picker. Deliberately
   * `.asUser()`: the app's own identity can list more spaces than the admin opening
   * settings is allowed to see, and offering those in a picker would leak their keys.
   * Background indexing still runs `.asApp()` via `listDocuments`.
   *
   * Returns `{ items, nextCursor }` like the other listing methods. The walk is capped
   * at about 2,500 spaces (10 x 250, the v2 maximum per request) so a huge site cannot
   * hold a 25-second resolver open; `nextCursor` stays non-null when the cap cut the list.
   */
  async listSpaces(cursor = null) {
    const items = [];
    let next = cursor;

    for (let pageCount = 0; pageCount < 10; pageCount += 1) {
      const query = new URLSearchParams({ limit: '250', status: 'current' });
      if (next) query.set('cursor', next);

      const page = await this.userRequest(`${API}/spaces?${query}`);
      for (const item of page?.results ?? []) {
        if (!item?.key) continue;
        items.push({
          spaceId: String(item.id ?? ''),
          spaceKey: String(item.key),
          name: item.name ? String(item.name) : String(item.key),
          type: item.type ? String(item.type) : null,
        });
      }

      next = cursorFrom(page?._links?.next);
      if (!next) break;
    }

    return { items, nextCursor: next };
  }

  async listDocuments(spaceKey, cursor = null) {
    const spaceId = await this.resolveSpaceId(spaceKey);

    const query = new URLSearchParams({ limit: String(this.pageSize) });
    if (cursor) query.set('cursor', String(cursor));

    const page = await this.request(`${API}/spaces/${encodeURIComponent(spaceId)}/pages?${query}`);
    const results = page?.results ?? [];

    return {
      items: results.map((item) => toRef(item, spaceKey)),
      // v2 paginates by opaque cursor, so the next link is the only reliable source of it.
      nextCursor: cursorFrom(page?._links?.next),
    };
  }

  async fetchDocument(documentId, version = null) {
    const page = await this.request(`${API}/pages/${encodeURIComponent(documentId)}?body-format=storage`);
    const bodyStorage = page?.body?.storage?.value;

    if (typeof bodyStorage !== 'string' || bodyStorage === '') {
      throw new Error(`Confluence page ${documentId} has no storage-format body`);
    }

    const current = Number(page?.version?.number ?? 1);
    if (version !== null && Number(version) !== current) {
      // v2's version endpoint returns metadata only, so a historical body cannot be read here.
      // Saying so beats silently analyzing the current text and calling it version N.
      throw new Error(`Confluence API v2 cannot read the body of page ${documentId} at version ${version}`);
    }

    return {
      ref: { ...toRef(page, await this.resolveSpaceKey(page.spaceId)), version: current },
      bodyStorage,
      author: toAuthor(page),
      authorSource: 'version_history',
      labels: await this.fetchLabels(documentId),
    };
  }

  /**
   * Page labels, as Confluence reports them. One extra request per page fetch, paid only when the
   * body was fetched anyway (a version bump or a first crawl), and the result feeds the sensitivity
   * chip: `confidential`, `pii`, `legal`, `draft`.
   *
   * A failed label read returns no labels instead of failing the analysis. The findings are the
   * product; the chip is derived metadata, and a transient error here must not cost a page its
   * analysis. The absence is honest — no label was read, so nothing is claimed.
   *
   * Personal (`my`) labels are skipped: they are per-user, so reading them as the app would only
   * ever report the app's own, and a restriction one person added for themselves is not a page
   * policy.
   */
  async fetchLabels(documentId) {
    const labels = [];
    let path = `${API}/pages/${encodeURIComponent(documentId)}/labels?limit=250`;

    // Labels are few in practice; the cap exists so a pathological page cannot hold the consumer
    // open request after request.
    for (let page = 0; path && page < 5; page += 1) {
      let response;
      try {
        response = await this.request(path);
      } catch {
        return labels;
      }

      for (const label of response?.results ?? []) {
        if (label?.prefix === 'my') continue;
        if (typeof label?.name === 'string' && label.name !== '') labels.push(label.name);
      }

      path = response?._links?.next ?? null;
    }

    return labels;
  }

  extractText(snapshot) {
    return storageToText(snapshot.bodyStorage);
  }

  async resolveSpaceKey(spaceId) {
    if (spaceId === undefined || spaceId === null || spaceId === '') {
      throw new Error('Confluence response is missing spaceId');
    }

    const id = String(spaceId);
    if (this.spaceKeys.has(id)) return this.spaceKeys.get(id);

    const space = await this.request(`${API}/spaces/${encodeURIComponent(id)}`);
    if (!space?.key) throw new Error(`Confluence space ${id} has no key`);

    this.spaceKeys.set(id, space.key);
    return space.key;
  }

  async resolveSpaceId(spaceKey) {
    if (this.spaceIds.has(spaceKey)) return this.spaceIds.get(spaceKey);

    const query = new URLSearchParams({ keys: spaceKey, limit: '1' });
    const spaces = await this.request(`${API}/spaces?${query}`);
    const id = spaces?.results?.[0]?.id;
    if (id === undefined) throw new Error(`Confluence space ${spaceKey} was not found`);

    this.spaceIds.set(spaceKey, String(id));
    return String(id);
  }
}

function toRef(page, spaceKey) {
  if (!page?.id || !spaceKey || page.spaceId === undefined) {
    throw new Error('Confluence response is missing id, spaceId or space key');
  }

  return {
    documentId: String(page.id),
    sourceKind: page.type === 'blogpost' ? 'blogpost' : 'page',
    spaceKey,
    spaceId: String(page.spaceId),
    title: page.title ?? '',
    version: Number(page.version?.number ?? 1),
    updatedAt: page.version?.createdAt ?? null,
  };
}

/**
 * Attribution comes from Atlassian's version metadata and nowhere else. If Confluence reports no
 * account id, the annotation is stored without an author rather than with a guess.
 *
 * v2 reports `version.authorId` and no display name; the account id is what the macro renders.
 */
function toAuthor(page) {
  return { accountId: page?.version?.authorId ?? null, displayName: null };
}

function cursorFrom(nextLink) {
  if (!nextLink) return null;

  try {
    const url = new URL(nextLink, 'https://example.invalid');
    return url.searchParams.get('cursor');
  } catch {
    return null;
  }
}

async function defaultRequest(path) {
  // Background work (crawl, analysis) has no user context, so it runs as the app.
  return requestAs('asApp', path);
}

async function defaultUserRequest(path) {
  // Settings resolvers run with a user context; the space picker must only show spaces
  // that user can actually open.
  return requestAs('asUser', path);
}

async function requestAs(identity, path) {
  // `api` is the default export, and requestConfluence only accepts a Route: a raw string throws
  // "You must create your route using the 'route' export". The path is built here from a fixed
  // base and encoded parameters, so wrapping it is safe; it never contains caller input.
  const { default: api, assumeTrustedRoute } = await import('@forge/api');
  const response = await api[identity]().requestConfluence(assumeTrustedRoute(path), {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    // The body carries the reason (deprecated endpoint, missing scope, wrong route). Without it a
    // 4xx here is indistinguishable from any other failure in the logs. The status is attached as
    // data too, so callers can treat a deleted page (404) as terminal rather than retrying it.
    const detail = await response.text().catch(() => '');
    const error = new Error(
      `Confluence request failed with ${response.status} for ${path}: ${String(detail).slice(0, 300)}`,
    );
    error.status = response.status;
    error.code = response.status === 404 ? 'page_not_found' : 'confluence_request_failed';
    throw error;
  }
  return response.json();
}
