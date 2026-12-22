import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  changeSummary,
  driftSummary,
  editedInVersionLabel,
  ownershipSummary,
  sensitivitySummary,
} from '../src/frontend/main-ui-kit/finding-detail.js';

test('each drift kind gets its own sentence, and none claims the issue was fixed', () => {
  const added = driftSummary({ changeKind: 'added' });
  const removed = driftSummary({ changeKind: 'removed' });
  const unflagged = driftSummary({ changeKind: 'unflagged' });

  assert.match(added, /first time/);
  assert.match(removed, /no longer on the page/);
  assert.match(removed, /does not mean the issue was fixed/);
  assert.match(unflagged, /still on the page/);
  assert.match(unflagged, /withdrawn by the model/);
  assert.notEqual(removed, unflagged, 'the two ways a finding can vanish must read differently');
});

test('an unclassified finding says nothing about drift rather than guessing', () => {
  assert.equal(driftSummary({ changeKind: null }), null);
  assert.equal(driftSummary({}), null);

  const summary = changeSummary({ analyzedVersion: 4, currentVersion: 4, changeKind: null });
  assert.match(summary, /still at version 4/);
  assert.doesNotMatch(summary, /first time|no longer/);
});

test('the change summary carries the drift sentence after the version facts', () => {
  const summary = changeSummary({ analyzedVersion: 4, currentVersion: 5, changeKind: 'carried' });

  assert.match(summary, /now at version 5/);
  assert.match(summary, /already flagged in the previous version/);
});

test('sensitivity is stated as missing, never invented', () => {
  assert.match(sensitivitySummary({}), /not classified/);
  assert.match(sensitivitySummary({ sensitivity: 'confidential' }), /confidential/);
});

test('ownership says who is recorded and that no owner is assigned', () => {
  const both = ownershipSummary({ authorAccountId: 'a1', verifierAccountId: 'a2' });
  assert.match(both, /No owner is assigned/);
  assert.match(both, /editor and the reviewer/);
  assert.match(both, /does not guess an owner/);

  const authorOnly = ownershipSummary({ authorAccountId: 'a1' });
  assert.match(authorOnly, /No owner is assigned/);
  assert.match(authorOnly, /version history/);
  assert.doesNotMatch(authorOnly, /reviewer above/, 'no reviewer is recorded, so none may be claimed');

  const verifierOnly = ownershipSummary({ verifierAccountId: 'a2' });
  assert.match(verifierOnly, /no editor is recorded/);

  const neither = ownershipSummary({});
  assert.match(neither, /No owner is assigned/);
  assert.match(neither, /neither an editor nor a reviewer/);
});

test('ownership never promotes the author to owner', () => {
  for (const finding of [
    { authorAccountId: 'a1', verifierAccountId: 'a2' },
    { authorAccountId: 'a1' },
    { verifierAccountId: 'a2' },
    {},
  ]) {
    const summary = ownershipSummary(finding);
    assert.ok(summary.startsWith('No owner is assigned'), 'the absence is stated, not implied');
    assert.doesNotMatch(summary, /owned by|assigned to|owner:/i, 'no person is named as the owner');
  }
});

test('the editor line names the version it came from, so it cannot read as authorship', () => {
  assert.equal(editedInVersionLabel(12), '· v12');
  assert.equal(editedInVersionLabel(1), '· v1');
  // No version, no claim: a reader must not be told "v0" or "vnull".
  assert.equal(editedInVersionLabel(null), null);
  assert.equal(editedInVersionLabel(undefined), null);
  assert.equal(editedInVersionLabel(0), null);
  assert.equal(editedInVersionLabel('12'), null);
  assert.equal(editedInVersionLabel(12.5), null);
});
