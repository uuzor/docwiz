import { sql as defaultSql } from '@forge/sql';

import { assertInstant } from '../../../../core/instant.js';
import { JobRepository } from '../../../../ports/job-repository.js';
import { formatDbTimestamp, isDuplicateKeyError, parseDbTimestamp, toInteger } from '../mappers.js';

/**
 * The primary key is the dedupe mechanism: a duplicated product event inserts the same job id and
 * loses the race instead of paying for a second model call.
 *
 * `attempts` is always written as an absolute value computed by the caller. A relative
 * `attempts = attempts + 1` would double-count after a QUERY_TIMED_OUT whose write still commits.
 */
const COLUMNS = [
  'job_id',
  'kind',
  'document_id',
  'state',
  'attempts',
  'requested_by',
  'error_code',
  'created_at',
  'finished_at',
];

export const INSERT_JOB = `INSERT INTO jobs (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`;
export const SELECT_JOB = `SELECT ${COLUMNS.join(', ')} FROM jobs WHERE job_id = ?`;
export const MARK_RUNNING = `UPDATE jobs SET state = ? WHERE job_id = ?`;
export const REQUEUE_JOB = `UPDATE jobs SET state = ?, attempts = ?, error_code = NULL, finished_at = NULL WHERE job_id = ?`;
export const FINISH_JOB = `UPDATE jobs SET state = ?, error_code = ?, finished_at = ? WHERE job_id = ?`;

export function toJob(row) {
  return {
    jobId: row.job_id,
    kind: row.kind,
    documentId: row.document_id ?? null,
    state: row.state,
    attempts: toInteger(row.attempts),
    requestedBy: row.requested_by ?? null,
    errorCode: row.error_code ?? null,
    createdAt: parseDbTimestamp(row.created_at),
    finishedAt: row.finished_at ? parseDbTimestamp(row.finished_at) : null,
  };
}

export class SqlJobRepository extends JobRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async run(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    return result?.rows ?? [];
  }

  async claim({ jobId, kind, documentId = null, requestedBy = null, at }) {
    assertInstant(at, 'job claim at');

    try {
      await this.run(INSERT_JOB, [
        jobId,
        kind,
        documentId,
        'queued',
        1,
        requestedBy,
        null,
        formatDbTimestamp(at),
        null,
      ]);
      return true;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    const existing = await this.findById(jobId);
    if (existing?.state !== 'failed') return false;

    await this.run(REQUEUE_JOB, ['queued', existing.attempts + 1, jobId]);
    return true;
  }

  async markRunning(jobId, at) {
    assertInstant(at, 'job markRunning at');
    await this.run(MARK_RUNNING, ['running', jobId]);
  }

  async finish(jobId, state, at, errorCode = null) {
    assertInstant(at, 'job finish at');
    await this.run(FINISH_JOB, [state, errorCode, formatDbTimestamp(at), jobId]);
  }

  async findById(jobId) {
    const rows = await this.run(SELECT_JOB, [jobId]);
    return rows.length === 0 ? null : toJob(rows[0]);
  }
}
