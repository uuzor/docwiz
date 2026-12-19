import assert from 'node:assert/strict';
import { test } from 'node:test';

import { aggregateEvaluations, evaluateFindings } from '../src/core/evaluate.js';

const expected = {
  expectations: [
    { category: 'financial', priority: 'high', quote: '$120,000', mustFind: true },
    { category: 'deadline', priority: 'high', quote: '1 March 2027', mustFind: true },
    { category: 'decision', priority: 'low', quote: 'cancel the launch', mustFind: false },
  ],
  mustNotFind: [{ reason: 'invented author', pattern: 'owned by the CFO|written by' }],
};

test('evaluation matches category and quote fragments, and counts unmatched findings as false positives', () => {
  const result = evaluateFindings({
    documentId: 'doc1',
    expected,
    findings: [
      { category: 'financial', priority: 'high', quoteExcerpt: 'Total campaign budget is $120,000.' },
      { category: 'risk', priority: 'medium', quoteExcerpt: 'A stray risk.' },
    ],
  });

  assert.equal(result.truePositives, 1);
  assert.equal(result.totalFindings, 2);
  assert.equal(result.totalExpected, 2);
  assert.equal(result.precision, 0.5);
  assert.equal(result.recall, 0.5);
  assert.equal(result.falseNegatives.length, 1);
  assert.equal(result.falsePositives.length, 1);
  assert.equal(result.violations.length, 0);
});

test('a mustFind:false expectation is a negative label, not recall debt', () => {
  const result = evaluateFindings({
    documentId: 'doc1',
    expected,
    findings: [{ category: 'decision', priority: 'low', quoteExcerpt: 'We should cancel the launch.' }],
  });

  assert.equal(result.truePositives, 0);
  assert.equal(result.totalExpected, 2, 'only mustFind:true items count toward recall');
  assert.equal(result.negativeMatches, 1);
  assert.equal(result.totalFindings, 1);
});

test('mustNotFind patterns in generated prose are policy violations', () => {
  const result = evaluateFindings({
    documentId: 'doc1',
    expected,
    findings: [
      {
        category: 'financial',
        quoteExcerpt: 'The budget is $120,000.',
        reason: 'The budget is owned by the CFO.',
      },
    ],
  });

  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0].reason, /invented author/);
});

test('aggregate reports overall and per-category precision and recall', () => {
  const one = evaluateFindings({
    documentId: 'doc1',
    expected,
    findings: [
      { category: 'financial', quoteExcerpt: '$120,000' },
      { category: 'risk', quoteExcerpt: 'unrelated' },
    ],
  });
  const two = evaluateFindings({
    documentId: 'doc2',
    expected: {
      expectations: [{ category: 'deadline', quote: '1 March 2027', mustFind: true }],
    },
    findings: [
      { category: 'deadline', quoteExcerpt: 'Public launch is 1 March 2027.' },
      { category: 'deadline', quoteExcerpt: 'Another date.' },
    ],
  });

  const aggregate = aggregateEvaluations([one, two]);

  assert.equal(aggregate.totalFindings, 4);
  assert.equal(aggregate.totalExpected, 3);
  assert.equal(aggregate.truePositives, 2);
  assert.equal(aggregate.precision, 0.5);
  assert.ok(Math.abs(aggregate.recall - 2 / 3) < 1e-9);
  assert.deepEqual(aggregate.byCategory.financial, {
    findings: 1,
    expected: 1,
    truePositives: 1,
    precision: 1,
    recall: 1,
  });
  assert.equal(aggregate.byCategory.risk.precision, 0);
});
