/**
 * Persistence contract for documents. The core depends on this; the SQL implementation lives
 * in infrastructure. Timestamps cross this boundary as Date objects — the string coercion that
 * Forge SQL forces stays inside the adapter.
 *
 * @typedef {Object} Document
 * @property {string} documentId
 * @property {'page'|'blogpost'|'attachment'} sourceKind
 * @property {string|null} containerId
 * @property {string} spaceKey
 * @property {string} spaceId
 * @property {string} title
 * @property {string|null} fileName
 * @property {string|null} mimeType
 * @property {number|null} byteSize
 * @property {number|null} tokenEstimate
 * @property {number} currentVersion
 * @property {number|null} analyzedVersion
 * @property {string|null} contentHash
 * @property {string|null} snapshotRef
 * @property {'pending'|'indexed'|'stale'|'trashed'} indexState
 * @property {Date|null} indexedAt
 * @property {Date|null} lastAnalyzedAt
 * @property {Date} updatedAt
 */

export const INDEX_STATES = Object.freeze(['pending', 'indexed', 'stale', 'trashed']);

export class DocumentRepository {
  /** Idempotent: safe to repeat, which matters because a timed-out write may still commit. */
  async upsert(_document) {
    throw new Error('upsert not implemented');
  }

  /** @returns {Promise<Document|null>} */
  async findById(_documentId) {
    throw new Error('findById not implemented');
  }

  /** @returns {Promise<Document[]>} */
  async listBySpace(_spaceKey, _options = {}) {
    throw new Error('listBySpace not implemented');
  }

  /** `at` is required: the same retried write must record the same instant. */
  async markIndexed(_documentId, _details) {
    throw new Error('markIndexed not implemented');
  }

  /** `at` is required: the same retried write must record the same instant. */
  async markAnalyzed(_documentId, _details) {
    throw new Error('markAnalyzed not implemented');
  }

  /**
   * The page moved past the version that was indexed. Called from the event path, where the
   * version is known without reading the body; the crawl is what brings it back to `indexed`.
   */
  async markStale(_documentId, _details) {
    throw new Error('markStale not implemented');
  }

  /** @returns {Promise<Record<string, number>>} counts keyed by index state */
  async countByState(_spaceKey) {
    throw new Error('countByState not implemented');
  }
}

export function assertDocumentRepository(repository) {
  const required = [
    'upsert',
    'findById',
    'listBySpace',
    'markIndexed',
    'markAnalyzed',
    'markStale',
    'countByState',
  ];
  const missing = required.filter((method) => typeof repository?.[method] !== 'function');
  if (missing.length > 0) {
    throw new TypeError(`DocumentRepository is missing: ${missing.join(', ')}`);
  }
  return repository;
}
