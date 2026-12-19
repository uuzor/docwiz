import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SENSITIVITY_LEVELS, sensitivityFromLabels } from '../src/core/sensitivity.js';

test('each recognised label maps to its level and reports which label it came from', () => {
  assert.deepEqual(sensitivityFromLabels(['confidential']), { level: 'confidential', label: 'confidential' });
  assert.deepEqual(sensitivityFromLabels(['pii']), { level: 'pii', label: 'pii' });
  assert.deepEqual(sensitivityFromLabels(['legal']), { level: 'legal', label: 'legal' });
  assert.deepEqual(sensitivityFromLabels(['draft']), { level: 'draft', label: 'draft' });
});

test('a page carrying several labels takes the most restrictive one', () => {
  assert.deepEqual(sensitivityFromLabels(['draft', 'legal', 'confidential']), {
    level: 'confidential',
    label: 'confidential',
  });
  assert.deepEqual(sensitivityFromLabels(['draft', 'pii', 'confidential']), { level: 'pii', label: 'pii' });
  assert.deepEqual(sensitivityFromLabels(['draft', 'legal']), { level: 'legal', label: 'legal' });

  // The order in the list must not matter, only the level.
  assert.deepEqual(sensitivityFromLabels(['pii', 'confidential']), sensitivityFromLabels(['confidential', 'pii']));
});

test('labels are matched case-insensitively and with the global prefix Confluence shows', () => {
  assert.deepEqual(sensitivityFromLabels(['  Global:Confidential ']), {
    level: 'confidential',
    label: 'confidential',
  });
});

test('a label nobody agreed on is ignored rather than guessed at', () => {
  assert.equal(sensitivityFromLabels(['internal', 'important', 'tps-report', 'draft-2']), null);
  assert.equal(sensitivityFromLabels([]), null);
  assert.equal(sensitivityFromLabels(null), null);
  assert.equal(sensitivityFromLabels('confidential'), null, 'a bare string is not a label list');
});

test('an alias maps to the level it means, and the matched alias is what gets reported', () => {
  assert.deepEqual(sensitivityFromLabels(['personal-data']), { level: 'pii', label: 'personal-data' });
  assert.deepEqual(sensitivityFromLabels(['privileged']), { level: 'legal', label: 'privileged' });
});

test('the level vocabulary is ordered most restrictive first', () => {
  assert.deepEqual([...SENSITIVITY_LEVELS], ['pii', 'confidential', 'legal', 'draft']);
});
