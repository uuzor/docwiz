/**
 * Crawl state, one row per space. The schedule has no cron and one invocation is capped at 900
 * seconds, so the cursor and the run state live here: a killed invocation resumes from the cursor
 * instead of starting the space again.
 *
 * `claimRun` is the "already running" guard. Two schedules can overlap — an hourly trigger that
 * fires while the previous crawl is still working — and only one of them may crawl the space.
 */
export class SpaceRepository {
  /** @returns {Promise<object|null>} */
  async get(_spaceKey) {
    throw new Error('get not implemented');
  }

  /**
   * @returns {Promise<{claimed: boolean, resumed: boolean, documentsIndexed: number, reason?: string}>}
   */
  async claimRun(_input) {
    throw new Error('claimRun not implemented');
  }

  /**
   * Absolute counts only: a relative increment would double-count a timed-out write. The opaque
   * pagination cursor is not stored here — `spaces.cursor_document_id` is 64 characters and a
   * Confluence cursor is opaque and longer, so it lives in `app_config` instead.
   */
  async progress(_input) {
    throw new Error('progress not implemented');
  }

  async finish(_input) {
    throw new Error('finish not implemented');
  }

  /** @returns {Promise<object[]>} */
  async list(_options) {
    throw new Error('list not implemented');
  }
}
