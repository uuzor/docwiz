import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONFIDENCE_FLOOR_KEY,
  MAX_FINDINGS_KEY,
  parseConfidenceFloor,
  parseMaxFindings,
  readAnalysisSettings,
  readDailyTokenBudget,
  spaceScopedKey,
} from '../src/core/analysis-settings.js';
import { DAILY_TOKEN_BUDGET_KEY } from '../src/core/budget.js';
import { CONFIDENCE_FLOOR, MAX_FINDINGS_PER_PAGE } from '../src/core/calibrate.js';

function configRepo(values = {}) {
  return { get: async (key) => (key in values ? values[key] : null) };
}

test('without a repository the built-in defaults apply', async () => {
  const settings = await readAnalysisSettings();

  assert.deepEqual(settings, { confidenceFloor: CONFIDENCE_FLOOR, maxFindings: MAX_FINDINGS_PER_PAGE });
});

test('global values are read when no space override exists', async () => {
  const settings = await readAnalysisSettings({
    configRepository: configRepo({ [CONFIDENCE_FLOOR_KEY]: '0.6', [MAX_FINDINGS_KEY]: '5' }),
    spaceKey: 'solenym',
  });

  assert.deepEqual(settings, { confidenceFloor: 0.6, maxFindings: 5 });
});

test('a space override wins over the global value', async () => {
  const settings = await readAnalysisSettings({
    configRepository: configRepo({
      [CONFIDENCE_FLOOR_KEY]: '0.6',
      [MAX_FINDINGS_KEY]: '5',
      [spaceScopedKey(CONFIDENCE_FLOOR_KEY, 'policy')]: '0.85',
      [spaceScopedKey(MAX_FINDINGS_KEY, 'policy')]: '3',
    }),
    spaceKey: 'policy',
  });

  assert.deepEqual(settings, { confidenceFloor: 0.85, maxFindings: 3 });
});

test('a malformed setting falls back to the default instead of stopping analysis', () => {
  assert.equal(parseConfidenceFloor('not a number'), CONFIDENCE_FLOOR);
  assert.equal(parseConfidenceFloor('1.4'), CONFIDENCE_FLOOR);
  assert.equal(parseConfidenceFloor(''), CONFIDENCE_FLOOR);
  assert.equal(parseConfidenceFloor(null), CONFIDENCE_FLOOR);
  assert.equal(parseConfidenceFloor('0'), 0);
  assert.equal(parseConfidenceFloor('0.55'), 0.55);

  assert.equal(parseMaxFindings('0'), MAX_FINDINGS_PER_PAGE);
  assert.equal(parseMaxFindings('2.5'), MAX_FINDINGS_PER_PAGE);
  assert.equal(parseMaxFindings('-1'), MAX_FINDINGS_PER_PAGE);
  assert.equal(parseMaxFindings(undefined), MAX_FINDINGS_PER_PAGE);
  assert.equal(parseMaxFindings('4'), 4);
});

test('the daily token budget is unset until configured, and a space override of 0 wins', async () => {
  assert.equal(await readDailyTokenBudget({ configRepository: configRepo(), spaceKey: 'policy' }), null);
  assert.equal(await readDailyTokenBudget(), null);

  const global = configRepo({ [DAILY_TOKEN_BUDGET_KEY]: '500000' });
  assert.equal(await readDailyTokenBudget({ configRepository: global, spaceKey: 'policy' }), 500000);

  const scopedZero = configRepo({
    [DAILY_TOKEN_BUDGET_KEY]: '500000',
    [spaceScopedKey(DAILY_TOKEN_BUDGET_KEY, 'policy')]: '0',
  });
  assert.equal(
    await readDailyTokenBudget({ configRepository: scopedZero, spaceKey: 'POLICY' }),
    0,
    'zero is a configured stop, and scoped keys are case-insensitive',
  );

  const malformedScoped = configRepo({
    [DAILY_TOKEN_BUDGET_KEY]: '500000',
    [spaceScopedKey(DAILY_TOKEN_BUDGET_KEY, 'policy')]: 'lots',
  });
  assert.equal(await readDailyTokenBudget({ configRepository: malformedScoped, spaceKey: 'policy' }), 500000);
});

test('a malformed space override falls back to the global value, not the constant', async () => {
  const settings = await readAnalysisSettings({
    configRepository: configRepo({
      [CONFIDENCE_FLOOR_KEY]: '0.6',
      [spaceScopedKey(CONFIDENCE_FLOOR_KEY, 'policy')]: 'not a number',
    }),
    spaceKey: 'policy',
  });

  assert.equal(settings.confidenceFloor, 0.6);
});

test('the scoped key keeps the global key readable on its own', () => {
  assert.equal(spaceScopedKey(MAX_FINDINGS_KEY, 'solenym'), 'analysis.max_findings_per_page:solenym');
  assert.equal(spaceScopedKey(MAX_FINDINGS_KEY, null), 'analysis.max_findings_per_page');
  assert.equal(
    spaceScopedKey(MAX_FINDINGS_KEY, ' SOLENYM '),
    'analysis.max_findings_per_page:solenym',
    'space keys are case-insensitive, so writer and reader casing cannot miss each other',
  );
});
