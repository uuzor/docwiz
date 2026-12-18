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
  constructor({ request = defaultRequest, pageSize = 50 } = {}) {
    super();
    this.request = request;
    this.pageSize = pageSize;
    this.spaceKeys = new Map();
    this.spaceIds = new Map();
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
      // Labels are not used by the pipeline; fetching them would be a second request per page.
      labels: [],
    };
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
  // `api` is the default export, and requestConfluence only accepts a Route: a raw string throws
  // "You must create your route using the 'route' export". The path is built here from a fixed
  // base and encoded parameters, so wrapping it is safe; it never contains caller input.
  const { default: api, assumeTrustedRoute } = await import('@forge/api');
  const response = await api
    .asApp()
    .requestConfluence(assumeTrustedRoute(path), { headers: { Accept: 'application/json' } });

  if (!response.ok) {
    // The body carries the reason (deprecated endpoint, missing scope, wrong route). Without it a
    // 4xx here is indistinguishable from any other failure in the logs.
    const detail = await response.text().catch(() => '');
    throw new Error(`Confluence request failed with ${response.status} for ${path}: ${String(detail).slice(0, 300)}`);
  }
  return response.json();
}
