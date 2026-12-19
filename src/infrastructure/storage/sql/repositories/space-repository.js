import { randomUUID } from 'node:crypto';

import { sql as defaultSql } from '@forge/sql';

import { assertInstant } from '../../../../core/instant.js';
import { SpaceRepository } from '../../../../ports/space-repository.js';
import { formatDbTimestamp, isDuplicateKeyError, parseDbTimestamp, toInteger } from '../mappers.js';
import { limitClause } from '../limit.js';

/**
 * The resumable crawl state. `claimRun` is the only interesting method: the hourly schedule can
 * fire while the previous crawl is still working, so a run has to win the claim before it reads a
 * single page.
 *
 * The claim is insert-then-conditional-update, the same primitive jobs uses. The insert is atomic
 * by primary key; reclaiming a stale row carries the previous claim token in its WHERE clause,
 * and the caller only trusts the claim after reading its own token back, because Forge SQL does
 * not report affected rows. The token lives in `cursor_document_id` — that column is not used
 * for the pagination cursor (which lives in app_config), and a UUID fits its 64 characters with
 * room to spare. It must be a unique token, not a timestamp: DATETIME has second precision, so
 * two claimants in the same second would read back the same stamp and both believe they won
 * (reproduced against MySQL: 29 of 30 concurrent same-instant claims double-claimed).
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
// Inline clamped bounds only: Forge rejects a placeholder in LIMIT (see ../limit.js).
const SELECT_SPACES_BY_STATE_BASE = `SELECT ${COLUMNS.join(', ')} FROM spaces WHERE state = ? ORDER BY updated_at`;
export const SELECT_SPACES_BY_STATE = `${SELECT_SPACES_BY_STATE_BASE} LIMIT 100`;
const SELECT_SPACES_BASE = `SELECT ${COLUMNS.join(', ')} FROM spaces ORDER BY updated_at`;
export const CLAIM_SPACE = `UPDATE spaces SET state = ?, last_run_state = ?, cursor_document_id = ?, last_error = NULL, updated_at = ? WHERE space_key = ? AND cursor_document_id IS NULL`;
export const CLAIM_SPACE_WITH_TOKEN = `UPDATE spaces SET state = ?, last_run_state = ?, cursor_document_id = ?, last_error = NULL, updated_at = ? WHERE space_key = ? AND cursor_document_id = ?`;
export const PROGRESS_SPACE = `UPDATE spaces SET documents_indexed = ?, updated_at = ? WHERE space_key = ?`;
export const FINISH_SPACE = `UPDATE spaces SET state = ?, last_run_state = ?, last_error = ?, cursor_document_id = NULL, updated_at = ? WHERE space_key = ?`;
export const FINISH_SPACE_COMPLETE = `UPDATE spaces SET state = ?, last_run_state = ?, last_error = ?, cursor_document_id = NULL, last_full_run = ?, updated_at = ? WHERE space_key = ?`;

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
    claimToken: row.cursor_document_id ?? null,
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

  async claimRun({ spaceKey, spaceId = null, source = 'confluence', at, staleAfterMs, claimToken = randomUUID() }) {
    assertInstant(at, 'claimRun at');
    const stamp = formatDbTimestamp(at);

    try {
      await this.run(INSERT_SPACE, [spaceKey, spaceId ?? spaceKey, source, null, INDEXING, claimToken, 0, null, 'running', null, stamp]);
      return { claimed: true, resumed: false, documentsIndexed: 0, claimToken };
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

    // Conditional on the token this claimant observed: only the first writer to move
    // the row off that token can win, however the two runs interleave afterwards.
    const previousToken = existing?.claimToken ?? null;
    if (previousToken === null) {
      await this.run(CLAIM_SPACE, [INDEXING, 'running', claimToken, stamp, spaceKey]);
    } else {
      await this.run(CLAIM_SPACE_WITH_TOKEN, [INDEXING, 'running', claimToken, stamp, spaceKey, previousToken]);
    }

    // Read back: Forge SQL does not say how many rows the conditional update touched, so the
    // row itself is the proof — and a unique token is proof a timestamp cannot give, because
    // a rival claimant overwriting the row after our update changes the token we read back.
    const claimed = await this.get(spaceKey);
    if (claimed?.lastRunState !== 'running' || claimed?.claimToken !== claimToken) {
      return { claimed: false, resumed: false, documentsIndexed: claimed?.documentsIndexed ?? 0, reason: 'claim_lost' };
    }

    return {
      claimed: true,
      resumed: claimed.documentsIndexed > 0,
      documentsIndexed: claimed.documentsIndexed,
      claimToken,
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
    const bounded = limitClause(limit, { fallback: 100, max: 500 });
    const rows = state
      ? await this.run(`${SELECT_SPACES_BY_STATE_BASE} ${bounded}`, [state])
      : await this.run(`${SELECT_SPACES_BASE} ${bounded}`, []);
    return rows.map(toSpace);
  }
}

function isFresh(updatedAt, at, staleAfterMs) {
  if (!(updatedAt instanceof Date)) return false;
  if (!Number.isFinite(staleAfterMs)) return true;
  return at.getTime() - updatedAt.getTime() < staleAfterMs;
}

