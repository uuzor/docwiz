import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compareAnnotationSets } from '../scripts/lib/compare.js';

const item = (category, hash) => ({ category, quoteHash: hash });

test('runs that agree completely score full overlap', () => {
  const a = { annotations: [item('risk', 'h1'), item('action', 'h2')] };
  const result = compareAnnotationSets(a, structuredClone(a));

  assert.equal(result.shared, 2);
  assert.equal(result.jaccard, 1);
});

test('the same count with no shared items scores zero', () => {
  const a = { annotations: [item('risk', 'h1'), item('risk', 'h2')] };
  const b = { annotations: [item('risk', 'h3'), item('risk', 'h4')] };
  const result = compareAnnotationSets(a, b);

  assert.equal(result.keptA, result.keptB, 'counts match');
  assert.equal(result.jaccard, 0, 'but nothing is shared');
});

test('the same quote in a different category is a different finding', () => {
  const result = compareAnnotationSets(
    { annotations: [item('risk', 'h1')] },
    { annotations: [item('decision', 'h1')] },
  );

  assert.equal(result.shared, 0);
  assert.deepEqual(result.onlyA, ['risk:h1']);
});

test('two empty runs agree, rather than dividing by zero', () => {
  const result = compareAnnotationSets({ annotations: [] }, { annotations: [] });
  assert.equal(result.jaccard, 1);
});
