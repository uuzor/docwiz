import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classifyDrift, driftKey } from '../src/core/drift.js';

const TEXT = 'The launch is blocked on pricing. The budget is $120,000 and finance approves it.';

const finding = (overrides = {}) => ({
  id: 'a1',
  category: 'risk',
  quoteHash: 'h-risk'.padEnd(64, '0'),
  quoteExcerpt: 'The launch is blocked on pricing.',
  versionNumber: 3,
  status: 'needs_verification',
  ...overrides,
});

test('a finding whose quote survived is carried, not re-added', () => {
  const previous = [finding()];
  const next = [finding({ id: 'a1-v4', versionNumber: 4 })];

  const result = classifyDrift({ previous, next, text: TEXT, versionNumber: 4 });

  assert.equal(result.compared, true);
  assert.equal(result.next[0].changeKind, 'carried');
  assert.equal(result.next[0].changedAtVersion, 4);
  assert.deepEqual(result.counts, { added: 0, carried: 1, removed: 0, unflagged: 0 });
});

test('a finding with no predecessor is added, and only when there was something to compare', () => {
  const withPrior = classifyDrift({
    previous: [finding()],
    next: [finding({ id: 'b1', category: 'decision', quoteHash: 'h-decision'.padEnd(64, '0'), quoteExcerpt: 'The budget is $120,000' })],
    text: TEXT,
    versionNumber: 4,
  });

  assert.equal(withPrior.next[0].changeKind, 'added');

  // First analysis: nothing to compare against, so nothing is claimed.
  const firstRun = classifyDrift({ previous: [], next: [finding()], text: TEXT, versionNumber: 4 });
  assert.equal(firstRun.compared, false);
  assert.equal(firstRun.next[0].changeKind, null);
  assert.equal(firstRun.next[0].changedAtVersion, null);
});

test('a vanished finding is "removed" only when its words are gone from the page', () => {
  const previous = [finding()];
  const rewritten = 'The launch is blocked on legal review. The budget is $120,000.';

  const removed = classifyDrift({ previous, next: [], text: rewritten, versionNumber: 4 });
  assert.equal(removed.previous[0].changeKind, 'removed');
  assert.equal(removed.counts.removed, 1);

  // Same text, model changed its mind: the audit trail must not say the text went away.
  const unflagged = classifyDrift({ previous, next: [], text: TEXT, versionNumber: 4 });
  assert.equal(unflagged.previous[0].changeKind, 'unflagged');
  assert.equal(unflagged.counts.unflagged, 1);
});

test('a finding the policy suppressed is not drift, so it is left unclassified', () => {
  const previous = [finding()];
  const result = classifyDrift({
    previous,
    next: [],
    text: TEXT,
    versionNumber: 4,
    suppressedKeys: [driftKey(previous[0])],
  });

  assert.equal(result.previous[0].changeKind, null);
  assert.deepEqual(result.counts, { added: 0, carried: 0, removed: 0, unflagged: 0 });
});

test('a surviving finding is returned in previous too, so the caller can supersede it', () => {
  const previous = [finding()];
  const next = [finding({ id: 'a1-v4', versionNumber: 4 })];

  const result = classifyDrift({ previous, next, text: TEXT, versionNumber: 4 });

  assert.equal(result.previous.length, 1);
  assert.equal(result.previous[0].id, 'a1');
  assert.equal(result.previous[0].changeKind, null, 'superseded is not a drift kind');
});

test('the same quote in another category is a different finding', () => {
  const previous = [finding()];
  const next = [finding({ id: 'a1-other', category: 'requirement', versionNumber: 4 })];

  const result = classifyDrift({ previous, next, text: TEXT, versionNumber: 4 });

  assert.equal(result.next[0].changeKind, 'added');
  // The words are still on the page, so the old row is unflagged, not removed: only the category
  // changed, and the page did not.
  assert.equal(result.previous[0].changeKind, 'unflagged');
});

test('an integer version is required, because the classification is stamped with it', () => {
  assert.throws(() => classifyDrift({ previous: [], next: [], text: TEXT, versionNumber: '4' }), /integer versionNumber/);
});
