import { sql as defaultSql } from '@forge/sql';

import { startOfUtcDay, windowHourOf } from '../../../../core/budget.js';
import { assertInstant } from '../../../../core/instant.js';
import { LlmUsageRepository, validateUsage } from '../../../../ports/llm-usage-repository.js';
import { formatDbTimestamp, isDuplicateKeyError, toInteger } from '../mappers.js';

/**
 * Forge SQL adapter for the `llm_usage` ledger (migration v012).
 *
 * Writes follow the house rules: a timed-out write may still have committed, so a
 * retried consumer records the same derived id and the duplicate-key error is the
 * convergence signal, never a second ledger row.
 *
 * The per-space sum joins `documents` because the ledger deliberately carries no
 * space column — a call belongs to a document, and the document belongs to a space.
 * That join is also why these statements stay out of
 * `test/schema-repository-consistency.test.js`, whose single-table column checks
 * cannot see qualified columns from two tables; `test/integration/llm-usage.tidb.test.js`
 * proves the join against a real server instead.
 */

const COLUMNS = [
  'id',
  'window_hour',
  'model',
  'document_id',
  'tokens_in',
  'tokens_out',
  'credits',
  'outcome',
  'created_at',
];

const COLUMN_LIST = COLUMNS.join(', ');
const PLACEHOLDERS = COLUMNS.map(() => '?').join(', ');

export const INSERT_USAGE = `INSERT INTO llm_usage (${COLUMN_LIST}) VALUES (${PLACEHOLDERS})`;

export const SUM_TOKENS_FOR_SPACE = `SELECT COALESCE(SUM(llm_usage.tokens_in + llm_usage.tokens_out), 0) AS total_tokens FROM llm_usage JOIN documents ON documents.document_id = llm_usage.document_id WHERE documents.space_key = ? AND llm_usage.window_hour >= ? AND llm_usage.window_hour < ?`;

export const TOKENS_BY_SPACE_FOR_DAY = `SELECT documents.space_key AS space_key, COALESCE(SUM(llm_usage.tokens_in + llm_usage.tokens_out), 0) AS total_tokens FROM llm_usage JOIN documents ON documents.document_id = llm_usage.document_id WHERE llm_usage.window_hour >= ? AND llm_usage.window_hour < ? GROUP BY documents.space_key`;

export function toRow(usage) {
  const validated = validateUsage(usage);
  return {
    id: validated.id,
    window_hour: formatDbTimestamp(
      validated.windowHour instanceof Date ? validated.windowHour : windowHourOf(validated.at),
    ),
    model: validated.model,
    document_id: validated.documentId,
    tokens_in: validated.tokensIn,
    tokens_out: validated.tokensOut,
    // Recorded as 0 until a per-model price is known; tokens are the budgeted unit.
    credits: validated.credits,
    outcome: validated.outcome,
    created_at: formatDbTimestamp(validated.at),
  };
}

export class SqlLlmUsageRepository extends LlmUsageRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async run(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    return result?.rows ?? [];
  }

  async record(usage) {
    const row = toRow(usage);
    try {
      await this.run(
        INSERT_USAGE,
        COLUMNS.map((column) => row[column]),
      );
      return 'written';
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      return 'already-recorded';
    }
  }

  async sumTokensForSpaceOnDay(spaceKey, { dayStart } = {}) {
    if (!spaceKey) throw new TypeError('sumTokensForSpaceOnDay needs a spaceKey');
    const start = startOfUtcDay(assertInstant(dayStart, 'sumTokensForSpaceOnDay dayStart'));
    const end = new Date(start.getTime() + 86_400_000);
    const rows = await this.run(SUM_TOKENS_FOR_SPACE, [
      String(spaceKey),
      formatDbTimestamp(start),
      formatDbTimestamp(end),
    ]);
    // SUM/COALESCE arrive JSON-normalised (strings) through Forge, as elsewhere.
    return toInteger(rows[0]?.total_tokens) ?? 0;
  }

  async tokensBySpaceForDay({ dayStart } = {}) {
    const start = startOfUtcDay(assertInstant(dayStart, 'tokensBySpaceForDay dayStart'));
    const end = new Date(start.getTime() + 86_400_000);
    const rows = await this.run(TOKENS_BY_SPACE_FOR_DAY, [formatDbTimestamp(start), formatDbTimestamp(end)]);
    const totals = {};
    for (const row of rows) {
      if (!row.space_key) continue;
      totals[String(row.space_key)] = toInteger(row.total_tokens) ?? 0;
    }
    return totals;
  }
}
