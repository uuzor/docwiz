/**
 * Job records exist for two reasons: dedupe (one row per document version, enforced by the
 * primary key) and observability (what ran, what failed, and why).
 */
export class JobRepository {
  /**
   * Attempts to take ownership of a job. Returns false when another invocation already holds it.
   * A job left in `failed` can be reclaimed, so a retry after a transient failure makes progress.
   * @returns {Promise<boolean>}
   */
  async claim(_job) {
    throw new Error('claim not implemented');
  }

  async markRunning(_jobId, _at) {
    throw new Error('markRunning not implemented');
  }

  /** @param {'succeeded'|'failed'|'skipped'} state */
  async finish(_jobId, _state, _at, _errorCode = null) {
    throw new Error('finish not implemented');
  }

  async findById(_jobId) {
    throw new Error('findById not implemented');
  }
}

export function assertJobRepository(repository) {
  const required = ['claim', 'markRunning', 'finish', 'findById'];
  const missing = required.filter((method) => typeof repository?.[method] !== 'function');
  if (missing.length > 0) throw new TypeError(`JobRepository is missing: ${missing.join(', ')}`);
  return repository;
}
