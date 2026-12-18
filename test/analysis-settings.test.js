import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONFIDENCE_FLOOR_KEY,
  MAX_FINDINGS_KEY,
  parseConfidenceFloor,
  parseMaxFindings,
  readAnalysisSettings,
  spaceScopedKey,
} from '../src/core/analysis-settings.js';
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

test('the scoped key keeps the global key readable on its own', () => {
  assert.equal(spaceScopedKey(MAX_FINDINGS_KEY, 'solenym'), 'analysis.max_findings_per_page:solenym');
  assert.equal(spaceScopedKey(MAX_FINDINGS_KEY, null), 'analysis.max_findings_per_page');
});
