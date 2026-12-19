/**
 * The corpus layer's storage boundary: blocks, links and the version history the crawl discovers.
 * One version of one document is written as a unit, so a page re-indexed after an edit cannot leave
 * half of its old blocks behind next to half of its new ones.
 *
 * Block text is stored at rest, so versions are pruned at write time: only the last
 * RETAINED_VERSIONS versions keep blocks and links (current plus the two before it, which is
 * what change comparison needs). Version-history rows are exempt — they are small and are
 * the authorship record.
 */
export const RETAINED_VERSIONS = 3;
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
