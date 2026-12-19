/**
 * The ingestion boundary. Everything above this port (crawl, analysis, annotation)
 * is source-agnostic; v1 ships PageSource, the attachment branch adds AttachmentSource
 * without touching callers. See DOCUMENTATION.md §8.4 (attachment ingestion).
 */

export const SOURCE_KINDS = Object.freeze(['page', 'blogpost', 'attachment']);

export const AUTHOR_SOURCES = Object.freeze([
  'version_history',
  'docx_tracked_changes',
  'uploader_only',
]);

/**
 * @typedef {Object} DocumentRef
 * @property {string} documentId   page id, or attachment id once attachments land
 * @property {string} sourceKind   page | blogpost | attachment
 * @property {string} spaceKey
 * @property {string} spaceId    Atlassian space id; documents.space_id is NOT NULL
 * @property {string} title
 * @property {number} version
 * @property {string} updatedAt    ISO 8601
 */

/**
 * @typedef {Object} DocumentSnapshot
 * @property {DocumentRef} ref
 * @property {string} bodyStorage       storage-format XHTML (pages) or extracted text
 * @property {{ accountId: string, displayName: string }} author
 * @property {string} authorSource      one of AUTHOR_SOURCES
 * @property {string[]} labels
 */

export class DocumentSource {
  /** @returns {Promise<{ items: DocumentRef[], nextCursor: string | null }>} */
  async listDocuments(_spaceKey, _cursor = null) {
    throw new Error('listDocuments not implemented');
  }

  /**
   * Spaces the *requesting user* can see, for the settings space picker. Not part of
   * the crawl contract (`assertDocumentSource`), because background indexing never
   * needs it; the Confluence implementation is user-scoped on purpose — see
   * DOCUMENTATION.md §2.10 (app-index / user-read).
   * @returns {Promise<{ items: Array<{ spaceId: string, spaceKey: string, name: string, type: string }>, nextCursor: string | null }>}
   */
  async listSpaces() {
    throw new Error('listSpaces not implemented');
  }

  /** @returns {Promise<DocumentSnapshot>} */
  async fetchDocument(_documentId, _version = null) {
    throw new Error('fetchDocument not implemented');
  }

  /** Plain text for the model. Offsets are produced separately by the span layer. */
  extractText(_snapshot) {
    throw new Error('extractText not implemented');
  }
}

export function assertDocumentSource(source) {
  const required = ['listDocuments', 'fetchDocument', 'extractText'];
  const missing = required.filter((method) => typeof source?.[method] !== 'function');
  if (missing.length > 0) {
    throw new TypeError(`DocumentSource is missing: ${missing.join(', ')}`);
  }
  return source;
}
