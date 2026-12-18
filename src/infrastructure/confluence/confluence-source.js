import { DocumentSource } from '../../ports/content-port.js';

import { storageToText } from './storage-text.js';

/**
 * The real Confluence source. Requests run `.asUser()` so the reader's own permissions decide
 * what docwiz can see: an app that could read pages its users cannot would be a permission
 * escalation, not a feature.
 *
 * `request` is injected so this is testable without Forge: the default is the only part that
 * touches `@forge/api`, and it is imported lazily because that module only resolves at runtime.
 */
export class ConfluenceSource extends DocumentSource {
  constructor({ request = defaultRequest, pageSize = 50 } = {}) {
    super();
    this.request = request;
    this.pageSize = pageSize;
  }

  async listDocuments(spaceKey, cursor = null) {
    const start = cursor === null ? 0 : Number(cursor);
    if (!Number.isInteger(start) || start < 0) throw new TypeError(`invalid cursor: ${cursor}`);

    const query = new URLSearchParams({
      spaceKey,
      type: 'page',
      status: 'current',
      limit: String(this.pageSize),
      start: String(start),
    });
    const page = await this.request(`/wiki/rest/api/content?${query}`);
    const results = page?.results ?? [];

    return {
      items: results.map(toRef),
      // A full page means there is probably more; a short one means this is the end.
      nextCursor: results.length === this.pageSize ? String(start + results.length) : null,
    };
  }

  async fetchDocument(documentId, version = null) {
    const query = new URLSearchParams({ expand: 'body.storage,version,space' });
    if (version !== null) query.set('version', String(version));

    const page = await this.request(`/wiki/rest/api/content/${encodeURIComponent(documentId)}?${query}`);
    const bodyStorage = page?.body?.storage?.value;

    if (typeof bodyStorage !== 'string' || bodyStorage === '') {
      throw new Error(`Confluence page ${documentId} has no storage-format body`);
    }

    return {
      ref: toRef(page),
      bodyStorage,
      author: toAuthor(page),
      authorSource: 'version_history',
      labels: (page?.metadata?.labels?.results ?? page?.labels?.results ?? []).map((label) => label.name),
    };
  }

  extractText(snapshot) {
    return storageToText(snapshot.bodyStorage);
  }
}

function toRef(page) {
  const spaceId = page?.space?.id;
  if (!page?.id || !page?.space?.key || spaceId === undefined) {
    throw new Error('Confluence response is missing id, space.key or space.id');
  }

  return {
    documentId: String(page.id),
    sourceKind: page.type === 'blogpost' ? 'blogpost' : 'page',
    spaceKey: page.space.key,
    spaceId: String(spaceId),
    title: page.title ?? '',
    version: Number(page.version?.number ?? 1),
    updatedAt: page.version?.when ?? page.history?.lastUpdated?.when ?? null,
  };
}

/**
 * Attribution comes from Atlassian's version metadata and nowhere else. If Confluence reports no
 * account id, the annotation is stored without an author rather than with a guess.
 */
function toAuthor(page) {
  const by = page?.version?.by ?? page?.history?.lastUpdated?.by ?? null;
  if (!by?.accountId) return { accountId: null, displayName: null };

  return {
    accountId: by.accountId,
    displayName: by.displayName ?? by.publicName ?? by.accountId,
  };
}

async function defaultRequest(path) {
  const { api } = await import('@forge/api');
  const response = await api.asUser().requestConfluence(path, { headers: { Accept: 'application/json' } });

  if (!response.ok) {
    throw new Error(`Confluence request failed with ${response.status} for ${path}`);
  }
  return response.json();
}
