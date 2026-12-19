import { assertInstant } from '../core/instant.js';
import { assertOneOf } from '../core/taxonomy.js';

/**
 * The token ledger. Every model call that completes (or is refused by the platform
 * quota) writes one row, so spend per space per day is a query, not an estimate.
 * Rows are append-only facts: a retried consumer run derives the same id and the
 * duplicate insert is recognised instead of double-counting the call.
 */
export const LLM_USAGE_OUTCOMES = Object.freeze(['ok', 'incomplete', 'rejected', 'quota']);

export class LlmUsageRepository {
  /**
   * Records one call. Returns 'written', or 'already-recorded' when the same
   * logical call (same derived id) was already ledgered by an earlier attempt.
   * @returns {Promise<'written'|'already-recorded'>}
   */
  async record(_usage) {
    throw new Error('record not implemented');
  }

  /** Total tokens (in + out) ledgered for a space on the UTC day containing `dayStart`. */
  async sumTokensForSpaceOnDay(_spaceKey, _options = {}) {
    throw new Error('sumTokensForSpaceOnDay not implemented');
  }

  /**
   * Tokens (in + out) per space for the UTC day containing `dayStart`, keyed by space key.
   * One grouped query for the settings screen's usage line, rather than one query per space.
   * @returns {Promise<Record<string, number>>}
   */
  async tokensBySpaceForDay(_options = {}) {
    throw new Error('tokensBySpaceForDay not implemented');
  }
}

export function assertLlmUsageRepository(repository) {
  const required = ['record', 'sumTokensForSpaceOnDay', 'tokensBySpaceForDay'];
  const missing = required.filter((method) => typeof repository?.[method] !== 'function');
  if (missing.length > 0) throw new TypeError(`LlmUsageRepository is missing: ${missing.join(', ')}`);
  return repository;
}

/**
 * Validation at the port boundary, shared by both implementations so the in-memory
 * fake cannot accept a row the SQL ledger would refuse. `credits` is recorded as 0
 * until a per-model price is known: tokens are the honest unit today, and inventing
 * a dollar figure per call would be a fabricated ledger.
 */
export function validateUsage(usage) {
  if (!usage?.id) throw new TypeError('usage id is required');
  assertInstant(usage.at, 'usage at');

  const tokensIn = usage.tokensIn ?? 0;
  const tokensOut = usage.tokensOut ?? 0;
  const credits = usage.credits ?? 0;
  for (const [label, value] of [['tokensIn', tokensIn], ['tokensOut', tokensOut]]) {
    if (!Number.isInteger(value) || value < 0) throw new TypeError(`${label} must be a non-negative integer, got ${value}`);
  }
  if (!Number.isFinite(credits) || credits < 0) {
    throw new TypeError(`credits must be a non-negative number, got ${credits}`);
  }

  const outcome = usage.outcome ?? 'ok';
  assertOneOf(outcome, LLM_USAGE_OUTCOMES, 'usage outcome');

  return {
    ...usage,
    model: usage.model ? String(usage.model) : 'unknown',
    documentId: usage.documentId ? String(usage.documentId) : null,
    tokensIn,
    tokensOut,
    credits,
    outcome,
  };
}
