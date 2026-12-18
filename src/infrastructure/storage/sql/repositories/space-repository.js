import { sql as defaultSql } from '@forge/sql';

import { assertInstant } from '../../../../core/instant.js';
import { SpaceRepository } from '../../../../ports/space-repository.js';
import { formatDbTimestamp, isDuplicateKeyError, parseDbTimestamp, toInteger } from '../mappers.js';

/**
 * The resumable crawl state. `claimRun` is the only interesting method: the hourly schedule can
 * fire while the previous crawl is still working, so a run has to win the claim before it reads a
 * single page.
 *
 * The claim is insert-then-conditional-update, the same primitive jobs uses. The insert is atomic
 * by primary key; the update carries the staleness rule in its WHERE clause, and the caller only
 * trusts the claim after reading the row back, because Forge SQL does not report affected rows.
 */
const COLUMNS = [
  'space_key',
  'space_id',
  'source',
  'team_ari',
  'state',
  'cursor_document_id',
  'documents_indexed',
  'last_full_run',
  'last_run_state',
  'last_error',
  'updated_at',
];

export const INSERT_SPACE = `INSERT INTO spaces (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`;
export const SELECT_SPACE = `SELECT ${COLUMNS.join(', ')} FROM spaces WHERE space_key = ?`;
export const SELECT_SPACES_BY_STATE = `SELECT ${COLUMNS.join(', ')} FROM spaces WHERE state = ? ORDER BY updated_at LIMIT ?`;
export const CLAIM_SPACE = `UPDATE spaces SET state = ?, last_run_state = ?, last_error = NULL, updated_at = ? WHERE space_key = ?`;
export const PROGRESS_SPACE = `UPDATE spaces SET documents_indexed = ?, updated_at = ? WHERE space_key = ?`;
export const FINISH_SPACE = `UPDATE spaces SET state = ?, last_run_state = ?, last_error = ?, updated_at = ? WHERE space_key = ?`;
export const FINISH_SPACE_COMPLETE = `UPDATE spaces SET state = ?, last_run_state = ?, last_error = ?, last_full_run = ?, updated_at = ? WHERE space_key = ?`;

export const INDEXING = 'indexing';
export const IDLE = 'idle';

export function toSpace(row) {
  return {
    spaceKey: row.space_key,
    spaceId: row.space_id,
    source: row.source,
    teamAri: row.team_ari ?? null,
    state: row.state,
    cursorDocumentId: row.cursor_document_id ?? null,
    documentsIndexed: toInteger(row.documents_indexed) ?? 0,
    lastFullRun: parseDbTimestamp(row.last_full_run),
    lastRunState: row.last_run_state ?? null,
    lastError: row.last_error ?? null,
    updatedAt: parseDbTimestamp(row.updated_at),
  };
}

export class SqlSpaceRepository extends SpaceRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async run(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    return result?.rows ?? [];
  }

  async get(spaceKey) {
    const rows = await this.run(SELECT_SPACE, [spaceKey]);
    return rows.length === 0 ? null : toSpace(rows[0]);
  }

  async claimRun({ spaceKey, spaceId = null, source = 'confluence', at, staleAfterMs }) {
    assertInstant(at, 'claimRun at');
    const stamp = formatDbTimestamp(at);

    try {
      await this.run(INSERT_SPACE, [spaceKey, spaceId ?? spaceKey, source, null, INDEXING, null, 0, null, 'running', null, stamp]);
      return { claimed: true, resumed: false, documentsIndexed: 0 };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    const existing = await this.get(spaceKey);
    if (existing && existing.lastRunState === 'running' && isFresh(existing.updatedAt, at, staleAfterMs)) {
      return {
        claimed: false,
        resumed: false,
        documentsIndexed: existing.documentsIndexed,
        reason: 'already_running',
      };
    }

    await this.run(CLAIM_SPACE, [INDEXING, 'running', stamp, spaceKey]);

    // Read back: Forge SQL does not say how many rows the conditional update touched, so the row
    // itself is the proof that this run owns the claim.
    const claimed = await this.get(spaceKey);
    // DATETIME has second precision, so the instant is compared at that precision.
    if (claimed?.lastRunState !== 'running' || secondsOf(claimed?.updatedAt) !== secondsOf(at)) {
      return { claimed: false, resumed: false, documentsIndexed: claimed?.documentsIndexed ?? 0, reason: 'claim_lost' };
    }

    return {
      claimed: true,
      resumed: claimed.documentsIndexed > 0,
      documentsIndexed: claimed.documentsIndexed,
    };
  }

  async progress({ spaceKey, documentsIndexed, at }) {
    assertInstant(at, 'progress at');
    if (!Number.isInteger(documentsIndexed) || documentsIndexed < 0) {
      throw new TypeError('progress needs an absolute documentsIndexed');
    }
    await this.run(PROGRESS_SPACE, [documentsIndexed, formatDbTimestamp(at), spaceKey]);
  }

  async finish({ spaceKey, at, state = 'complete', error = null }) {
    assertInstant(at, 'finish at');
    const stamp = formatDbTimestamp(at);

    if (state === 'complete') {
      await this.run(FINISH_SPACE_COMPLETE, [IDLE, state, error, stamp, stamp, spaceKey]);
      return;
    }
    await this.run(FINISH_SPACE, [IDLE, state, error, stamp, spaceKey]);
  }

  async list({ state = null, limit = 100 } = {}) {
    const rows = state
      ? await this.run(SELECT_SPACES_BY_STATE, [state, bound(limit)])
      : await this.run(`SELECT ${COLUMNS.join(', ')} FROM spaces ORDER BY updated_at LIMIT ?`, [bound(limit)]);
    return rows.map(toSpace);
  }
}

function secondsOf(instant) {
  return instant instanceof Date ? Math.floor(instant.getTime() / 1000) : null;
}

function isFresh(updatedAt, at, staleAfterMs) {
  if (!(updatedAt instanceof Date)) return false;
  if (!Number.isFinite(staleAfterMs)) return true;
  return at.getTime() - updatedAt.getTime() < staleAfterMs;
}

function bound(limit) {
  const value = Number(limit);
  if (!Number.isInteger(value) || value < 1) return 100;
  return Math.min(value, 500);
}
