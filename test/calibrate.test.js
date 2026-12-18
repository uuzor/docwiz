import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { calibrate } from '../src/core/calibrate.js';
import { hashQuote } from '../src/core/quote.js';
import { locateQuote } from '../src/core/spans.js';
import { storageToText } from '../src/infrastructure/confluence/storage-text.js';
import { CORPUS_DIR, EXPECTED_DIR } from './fixtures/index.js';

const finding = ({ spanStart, spanEnd, category = 'risk', priority = 'high', confidence = 0.9 }) => ({
  id: `${category}:${spanStart}`,
  category,
  priority,
  confidence,
  spanStart,
  spanEnd,
  quoteHash: `hash-${spanStart}`,
});

test('a finding below the confidence floor is not published', () => {
  const { kept, suppressed } = calibrate({
    annotations: [finding({ spanStart: 0, spanEnd: 20, confidence: 0.9 }), finding({ spanStart: 30, spanEnd: 50, confidence: 0.3 })],
  });

  assert.equal(kept.length, 1);
  assert.equal(suppressed.lowConfidence, 1);
  assert.deepEqual(suppressed.keys, ['risk:hash-30']);
});

test('a finding with no usable confidence is treated as below the floor', () => {
  const { kept, suppressed } = calibrate({ annotations: [finding({ spanStart: 0, spanEnd: 20, confidence: null })] });

  assert.equal(kept.length, 0);
  assert.equal(suppressed.lowConfidence, 1);
});

test('two findings on the same sentence collapse into the stronger one', () => {
  const { kept, suppressed } = calibrate({
    annotations: [
      finding({ spanStart: 0, spanEnd: 40, category: 'risk', priority: 'high', confidence: 0.8 }),
      finding({ spanStart: 5, spanEnd: 30, category: 'requirement', priority: 'high', confidence: 0.6 }),
      finding({ spanStart: 10, spanEnd: 25, category: 'action', priority: 'medium', confidence: 0.95 }),
    ],
  });

  assert.equal(kept.length, 1);
  assert.equal(kept[0].category, 'risk', 'severity outranks a more confident weaker claim');
  assert.equal(suppressed.overlapping, 2);
});

test('severity decides the merge even when the weaker claim is longer', () => {
  // The floor is lowered on purpose: this test is about which claim wins the merge, and at the
  // default floor the winning claim would be dropped afterwards for its confidence.
  const { kept } = calibrate({
    confidenceFloor: 0.5,
    annotations: [
      finding({ spanStart: 0, spanEnd: 50, category: 'question', priority: 'low', confidence: 0.9 }),
      finding({ spanStart: 10, spanEnd: 20, category: 'risk', priority: 'critical', confidence: 0.6 }),
    ],
  });

  assert.equal(kept.length, 1);
  assert.equal(kept[0].category, 'risk');
});

test('suppressed keys name the loser when a stronger claim replaces the incumbent', () => {
  const { kept, suppressed } = calibrate({
    annotations: [
      finding({ spanStart: 0, spanEnd: 50, category: 'question', priority: 'low', confidence: 0.9 }),
      finding({ spanStart: 10, spanEnd: 20, category: 'risk', priority: 'critical', confidence: 0.9 }),
    ],
  });

  assert.equal(kept.length, 1);
  assert.equal(kept[0].category, 'risk');
  assert.deepEqual(suppressed.keys, ['question:hash-0'], 'the replaced incumbent is the suppressed finding, not the winner');
});

test('a publishable claim beats a severe claim below the floor', () => {
  // Merge-before-floor must not let an unpublished critical claim take a confident
  // restatement down with it: eligibility outranks severity in the merge.
  const { kept, suppressed } = calibrate({
    annotations: [
      finding({ spanStart: 0, spanEnd: 50, category: 'risk', priority: 'critical', confidence: 0.6 }),
      finding({ spanStart: 10, spanEnd: 20, category: 'requirement', priority: 'high', confidence: 0.95 }),
    ],
  });

  assert.deepEqual(kept.map((entry) => entry.category), ['requirement']);
  assert.equal(suppressed.overlapping, 1);
  assert.deepEqual(suppressed.keys, ['risk:hash-0']);
});

test('adjacent spans are different findings, not duplicates', () => {
  const { kept, suppressed } = calibrate({
    annotations: [finding({ spanStart: 0, spanEnd: 10 }), finding({ spanStart: 10, spanEnd: 20 })],
  });

  assert.equal(kept.length, 2);
  assert.equal(suppressed.overlapping, 0);
});

test('the cap keeps the most severe findings and counts the rest', () => {
  const annotations = [
    finding({ spanStart: 0, spanEnd: 10, priority: 'low' }),
    finding({ spanStart: 20, spanEnd: 30, priority: 'critical' }),
    finding({ spanStart: 40, spanEnd: 50, priority: 'medium' }),
    finding({ spanStart: 60, spanEnd: 70, priority: 'high' }),
  ];

  const { kept, suppressed } = calibrate({ annotations, maxFindings: 2 });

  assert.equal(kept.length, 2);
  assert.deepEqual(kept.map((entry) => entry.priority), ['critical', 'high']);
  assert.equal(suppressed.overCap, 2);
});

test('the result does not depend on the order of the model output', () => {
  const annotations = [
    finding({ spanStart: 0, spanEnd: 40, category: 'risk', priority: 'high', confidence: 0.8 }),
    finding({ spanStart: 5, spanEnd: 30, category: 'requirement', priority: 'high', confidence: 0.8 }),
    finding({ spanStart: 50, spanEnd: 60, category: 'decision', priority: 'critical', confidence: 0.7 }),
    finding({ spanStart: 70, spanEnd: 80, category: 'action', priority: 'low', confidence: 0.2 }),
  ];

  const forward = calibrate({ annotations });
  const backward = calibrate({ annotations: [...annotations].reverse() });

  assert.deepEqual(
    forward.kept.map((entry) => entry.id),
    backward.kept.map((entry) => entry.id),
  );
  assert.deepEqual(forward.suppressed, backward.suppressed);
});

test('calibration does not mutate its input', () => {
  const annotations = [finding({ spanStart: 0, spanEnd: 10 }), finding({ spanStart: 5, spanEnd: 15 })];
  const snapshot = structuredClone(annotations);

  calibrate({ annotations });

  assert.deepEqual(annotations, snapshot);
});

test('an invalid policy is rejected rather than silently ignored', () => {
  assert.throws(() => calibrate({ annotations: [], confidenceFloor: 1.5 }), /confidenceFloor/);
  assert.throws(() => calibrate({ annotations: [], maxFindings: 0 }), /maxFindings/);
  assert.throws(() => calibrate({ annotations: [], maxFindings: 2.5 }), /maxFindings/);
});

const NOISY_PAGE = `Payments Platform — Q1 Planning
We will move the settlement ledger to the new provider in February.
The migration must keep p99 latency under 120 ms.
Priya to confirm the rollback plan by 9 January.
Budget for the migration is $60,000.
The vendor's SLA credits are unclear.
Onboarding docs for the new ledger are out of date.`;

/** Twelve candidates for six sentences: three real findings, each restated three ways, plus noise. */
const NOISY_CANDIDATES = [
  ['decision', 'high', 0.92, 'We will move the settlement ledger to the new provider in February'],
  ['decision', 'medium', 0.55, 'move the settlement ledger to the new provider'],
  ['decision', 'medium', 0.5, 'settlement ledger'],
  ['requirement', 'high', 0.9, 'The migration must keep p99 latency under 120 ms'],
  ['requirement', 'low', 0.6, 'p99 latency under 120 ms'],
  ['requirement', 'medium', 0.5, 'must keep p99 latency'],
  ['action', 'high', 0.85, 'Priya to confirm the rollback plan by 9 January'],
  ['action', 'medium', 0.6, 'confirm the rollback plan'],
  ['action', 'low', 0.5, 'Priya to confirm'],
  ['financial', 'high', 0.4, 'Budget for the migration is $60,000'],
  ['question', 'medium', 0.35, "The vendor's SLA credits are unclear"],
  ['question', 'low', 0.2, 'Onboarding docs for the new ledger are out of date'],
];

test('three claims restated three ways each collapse to three findings', () => {
  // The mechanism, not a claim about the model: the live model does not usually restate itself,
  // so this fixture is what proves the merge rule works, not what the model produces.

  const annotations = NOISY_CANDIDATES.map(([category, priority, confidence, quote]) => {
    const span = locateQuote(NOISY_PAGE, quote);
    assert.ok(span, `fixture quote missing from the page: ${quote}`);
    return { ...finding({ spanStart: span.start, spanEnd: span.end, category, priority, confidence }), quoteHash: hashQuote(quote) };
  });

  const { kept, suppressed } = calibrate({ annotations, confidenceFloor: 0.45 });

  assert.equal(annotations.length, 12);
  assert.equal(kept.length, 3, 'the same three claims, stated three ways each, are three findings');
  assert.deepEqual(kept.map((entry) => entry.category), ['decision', 'requirement', 'action']);
  assert.equal(suppressed.overlapping, 6);
  assert.equal(suppressed.lowConfidence, 3);
  assert.equal(suppressed.overCap, 0);

  // The survivor of each cluster is the whole sentence, not the fragment that happened to sort first.
  assert.equal(NOISY_PAGE.slice(kept[0].spanStart, kept[0].spanEnd), 'We will move the settlement ledger to the new provider in February');
  assert.equal(NOISY_PAGE.slice(kept[1].spanStart, kept[1].spanEnd), 'The migration must keep p99 latency under 120 ms');
  assert.equal(NOISY_PAGE.slice(kept[2].spanStart, kept[2].spanEnd), 'Priya to confirm the rollback plan by 9 January');
});

test('calibration never drops a golden finding from the corpus fixtures', async () => {
  const corpus = [];
  for (const name of await readdir(CORPUS_DIR)) {
    if (!name.endsWith('.json')) continue;
    corpus.push(JSON.parse(await readFile(join(CORPUS_DIR, name), 'utf8')));
  }

  const expectedFiles = (await readdir(EXPECTED_DIR)).filter((name) => name.endsWith('.json'));
  assert.equal(expectedFiles.length, corpus.length, 'every corpus document needs golden expectations');

  for (const name of expectedFiles) {
    const expected = JSON.parse(await readFile(join(EXPECTED_DIR, name), 'utf8'));
    const document = corpus.find((entry) => entry.documentId === expected.documentId);
    assert.ok(document, `${name}: no corpus document ${expected.documentId}`);

    const text = storageToText(document.bodyStorage);
    const annotations = expected.expectations
      .filter((item) => item.mustFind)
      .map((item) => {
        const span = locateQuote(text, item.quote);
        assert.ok(span, `${name}: golden quote not in the corpus: ${item.quote}`);
        return {
          ...finding({ spanStart: span.start, spanEnd: span.end, category: item.category, priority: item.priority, confidence: 0.8 }),
          quoteHash: hashQuote(item.quote),
        };
      });

    const { kept } = calibrate({ annotations });
    assert.equal(
      kept.length,
      annotations.length,
      `${name}: calibration suppressed a finding a human marked as required`,
    );
  }
});
