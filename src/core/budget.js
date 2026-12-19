import { assertInstant } from './instant.js';

/**
 * The daily token budget gate. Analysis spends Forge LLM quota, so the automatic path
 * checks what the space has already spent today (from the llm_usage ledger) before it
 * queues another model call.
 *
 * Enforcement scope, stated plainly: the gate lives in `enqueueAnalysis`, the automatic
 * page-event path, and it gates only the *model call*: an over-budget event still queues
 * an index-only job that refreshes the corpus for free. A user clicking "Analyze this
 * page" in the macro bypasses it on
 * purpose — the same way the manual path bypasses the excluded-spaces list — because a
 * human explicitly asking for one page is not unattended spending. That spend is still
 * recorded in the ledger, so it is visible and counts against the next automatic call.
 *
 * The gate compares spend already incurred with the budget, so a single large page can
 * overshoot it; preventing that overshoot would need a pre-call token estimate priced
 * against the remaining budget, which is a refinement for when real spaces show it
 * matters. What this prevents today is a space burning quota all day, page after page.
 */
export const DAILY_TOKEN_BUDGET_KEY = 'analysis.daily_token_budget';

/** Start of the UTC day containing `instant`. Budgets are calendar days in UTC. */
export function startOfUtcDay(instant) {
  const date = assertInstant(instant, 'startOfUtcDay instant');
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** The ledger's hour window for an instant: minutes and seconds truncated away, UTC. */
export function windowHourOf(instant) {
  const date = assertInstant(instant, 'windowHourOf instant');
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours()));
}

/**
 * Decides whether one more automatic analysis may be queued.
 *
 * `budgetTokens === null` means no budget is configured for the space and nothing is
 * gated: the admin surface (W11) writes the key, and until it does the gate must not
 * silently change behaviour for installed apps. `0` is a configured budget that is
 * already exhausted, which is how an admin stops all automatic analysis for a space.
 */
export function budgetDecision({ usedTokens = 0, budgetTokens = null } = {}) {
  if (!Number.isInteger(usedTokens) || usedTokens < 0) {
    throw new TypeError(`usedTokens must be a non-negative integer, got ${usedTokens}`);
  }
  if (budgetTokens !== null && (!Number.isInteger(budgetTokens) || budgetTokens < 0)) {
    throw new TypeError(`budgetTokens must be a non-negative integer or null, got ${budgetTokens}`);
  }

  if (budgetTokens === null) {
    return { allowed: true, enforced: false, usedTokens, budgetTokens, remainingTokens: null };
  }

  return {
    allowed: usedTokens < budgetTokens,
    enforced: true,
    usedTokens,
    budgetTokens,
    remainingTokens: Math.max(0, budgetTokens - usedTokens),
  };
}
