/**
 * The corpus layer's storage boundary: blocks, links and the version history the crawl discovers.
 * One version of one document is written as a unit, so a page re-indexed after an edit cannot leave
 * half of its old blocks behind next to half of its new ones.
 */
export class CorpusRepository {
  /** @returns {Promise<{blocks: number, links: number}>} */
  async replaceDocumentVersion(_input) {
    throw new Error('replaceDocumentVersion not implemented');
  }

  /** @returns {Promise<object[]>} */
  async listBlocks(_documentId, _versionNumber) {
    throw new Error('listBlocks not implemented');
  }

  /** @returns {Promise<object[]>} */
  async listLinks(_documentId, _versionNumber) {
    throw new Error('listLinks not implemented');
  }

  /** @returns {Promise<{inserted: boolean}>} */
  async recordVersion(_input) {
    throw new Error('recordVersion not implemented');
  }

  /** @returns {Promise<object[]>} newest first */
  async listVersions(_documentId, _limit) {
    throw new Error('listVersions not implemented');
  }
}
