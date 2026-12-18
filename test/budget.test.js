import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseDailyTokenBudget } from '../src/core/analysis-settings.js';
import { budgetDecision, startOfUtcDay, windowHourOf } from '../src/core/budget.js';

test('no configured budget means the gate does not engage', () => {
  assert.deepEqual(budgetDecision({ usedTokens: 999_999_999, budgetTokens: null }), {
    allowed: true,
    enforced: false,
    usedTokens: 999_999_999,
    budgetTokens: null,
    remainingTokens: null,
  });
});

test('spend at or over the budget stops automatic analysis', () => {
  assert.equal(budgetDecision({ usedTokens: 999, budgetTokens: 1000 }).allowed, true);
  assert.equal(budgetDecision({ usedTokens: 999, budgetTokens: 1000 }).remainingTokens, 1);
  assert.equal(budgetDecision({ usedTokens: 1000, budgetTokens: 1000 }).allowed, false);
  assert.equal(budgetDecision({ usedTokens: 0, budgetTokens: 0 }).allowed, false, 'a zero budget is configured exhaustion, not "unset"');
});

test('an invalid policy is rejected rather than silently ignored', () => {
  assert.throws(() => budgetDecision({ usedTokens: -1, budgetTokens: 10 }), /usedTokens/);
  assert.throws(() => budgetDecision({ usedTokens: 0, budgetTokens: 1.5 }), /budgetTokens/);
});

test('day and hour windows truncate in UTC', () => {
  const instant = new Date('2026-12-17T09:30:45.123Z');
  assert.equal(startOfUtcDay(instant).toISOString(), '2026-12-17T00:00:00.000Z');
  assert.equal(windowHourOf(instant).toISOString(), '2026-12-17T09:00:00.000Z');
});

test('budget parsing distinguishes unset from zero', () => {
  assert.equal(parseDailyTokenBudget(undefined), null);
  assert.equal(parseDailyTokenBudget(''), null);
  assert.equal(parseDailyTokenBudget('not a number'), null);
  assert.equal(parseDailyTokenBudget('-5'), null);
  assert.equal(parseDailyTokenBudget('0'), 0);
  assert.equal(parseDailyTokenBudget('250000'), 250000);
});
