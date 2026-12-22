import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bylineProperties } from '../src/core/byline.js';
import { matchingFindings, normaliseForMatch } from '../src/frontend/main-ui-kit/context-search.js';
import {
  authorSourceLabel,
  changeSummary,
  jiraIssueUrl,
  nextStepForStatus,
  sensitivitySummary,
  verdictOptions,
  whyImportant,
} from '../src/frontend/main-ui-kit/finding-detail.js';
import {
  categoryLabel,
  countByCategory,
  errorMessage,
  isAwaitingReview,
  priorityLabel,
  reasonText,
  sameSpaceKeys,
  statusLabel,
  verificationSummary,
} from '../src/frontend/main-ui-kit/messages.js';
import { pollOutcome } from '../src/frontend/main-ui-kit/polling.js';

test('a just-started crawl gets a grace period before a non-running poll settles it', () => {
  const idle = { state: 'idle', lastRunState: 'complete' };

  assert.equal(pollOutcome({ progress: idle, wasStarted: false, ticks: 1 }).settled, false);
  assert.equal(pollOutcome({ progress: idle, wasStarted: false, ticks: 4 }).settled, false);
  assert.equal(pollOutcome({ progress: idle, wasStarted: false, ticks: 5 }).settled, true, 'never started within grace');
});

test('a space seen running stays watched until it is no longer active', () => {
  const starting = pollOutcome({ progress: { state: 'idle', lastRunState: 'running' }, wasStarted: false, ticks: 1 });
  assert.equal(starting.started, true);
  assert.equal(starting.settled, false);

  const indexing = pollOutcome({ progress: { state: 'indexing', lastRunState: 'running' }, wasStarted: true, ticks: 2 });
  assert.equal(indexing.settled, false, 'still running');

  const finished = pollOutcome({ progress: { state: 'idle', lastRunState: 'complete' }, wasStarted: true, ticks: 3 });
  assert.equal(finished.settled, true, 'active then settled');
});

test('status, category and priority labels are human readable', () => {
  assert.equal(categoryLabel('action'), 'Action item');
  assert.equal(priorityLabel('critical'), 'Critical');
  assert.equal(statusLabel('needs_verification'), 'Needs review');
  assert.equal(statusLabel('inferred'), 'Needs review', 'legacy inferred rows read as review work');
  assert.equal(statusLabel('needs_reverification'), 'Needs re-verification');
  assert.equal(isAwaitingReview('inferred'), true);
  assert.equal(isAwaitingReview('needs_reverification'), true);
  assert.equal(isAwaitingReview('verified'), false);
  assert.equal(categoryLabel('unknown_kind'), 'unknown_kind');
});

test('category counts follow taxonomy order and ignore unknown categories', () => {
  const counts = countByCategory([
    { category: 'risk' },
    { category: 'decision' },
    { category: 'risk' },
    { category: 'unrecognised' },
  ]);

  assert.deepEqual(counts, [
    { category: 'decision', label: 'Decision', count: 1 },
    { category: 'risk', label: 'Risk', count: 2 },
  ]);
});

test('byline properties summarize the view without leaking a restricted page', () => {
  assert.deepEqual(bylineProperties({ status: 'restricted' }), {
    title: 'docwiz',
    tooltip: 'Findings are restricted for your account',
  });
  assert.equal(bylineProperties({ status: 'not_analyzed' }).title, 'docwiz · not analyzed');
  assert.equal(bylineProperties({ status: 'empty', annotations: [] }).title, 'docwiz · no findings');

  const ok = bylineProperties({
    status: 'ok',
    counts: { critical: 1, high: 2 },
    annotations: [
      { id: 'a1', status: 'needs_verification' },
      { id: 'a2', status: 'verified' },
      { id: 'a3', status: 'inferred' },
      { id: 'a4', status: 'needs_reverification' },
    ],
    stale: true,
  });
  assert.equal(ok.title, 'docwiz · 4 findings · Critical');
  assert.match(ok.tooltip, /Top priority: Critical/);
  assert.match(ok.tooltip, /3 need review/, 'legacy inferred and re-verification are review work too');
  assert.match(ok.tooltip, /Page changed since analysis/);
});

test('context-menu matching trims whitespace, ignores case and works both ways', () => {
  const annotations = [
    { id: 'a1', quoteExcerpt: 'The launch is blocked on pricing.' },
    { id: 'a2', quoteExcerpt: 'Budget for the migration is $60,000.' },
  ];

  assert.equal(normaliseForMatch('  The   Launch '), 'the launch');
  assert.deepEqual(matchingFindings(annotations, 'BLOCKED\non pricing').map((entry) => entry.id), ['a1']);
  assert.deepEqual(
    matchingFindings(annotations, 'The launch is blocked on pricing, and the deadline slipped').map((entry) => entry.id),
    ['a1'],
    'a selection longer than the stored excerpt still matches',
  );
  assert.deepEqual(matchingFindings(annotations, '   '), []);
  assert.deepEqual(matchingFindings(annotations, 'unrelated words'), []);
});

test('finding detail helpers explain why, what changed, sensitivity and next step', () => {
  const why = whyImportant({ category: 'risk', priority: 'high', confidence: 0.92 });
  assert.match(why, /Risk/);
  assert.match(why, /92% model confidence/);
  assert.match(why, /lead until a person verifies/);

  assert.match(nextStepForStatus('needs_verification'), /verify or reject/);
  assert.match(nextStepForStatus('needs_reverification'), /page changed since this finding was verified/i);
  assert.match(nextStepForStatus('verified'), /mark the finding resolved/);
  assert.match(nextStepForStatus('resolved'), /Nothing further/);

  assert.match(
    changeSummary({ analyzedVersion: 2, currentVersion: 5, pageChanged: true }),
    /page is now at version 5/,
  );
  assert.match(changeSummary({ analyzedVersion: 2, currentVersion: 2, pageChanged: false }), /unchanged since analysis/);

  assert.match(sensitivitySummary({}), /not classified/);
  assert.equal(authorSourceLabel('version_history'), 'Page version history (last editor of this version)');
  assert.deepEqual(verdictOptions('needs_verification'), ['verified', 'rejected', 'resolved']);
  assert.deepEqual(verdictOptions('verified'), ['rejected', 'resolved']);
});

test('Jira issue links derive from the site origin and never fabricate one', () => {
  assert.equal(
    jiraIssueUrl('https://one-atlas-magy.atlassian.net/wiki', 'ENG-42'),
    'https://one-atlas-magy.atlassian.net/browse/ENG-42',
  );
  assert.equal(jiraIssueUrl(null, 'ENG-42'), null);
  assert.equal(jiraIssueUrl('https://one-atlas-magy.atlassian.net/wiki', null), null);
  assert.equal(jiraIssueUrl('not a url', 'ENG-42'), null);
});

test('reason codes become prose and errors become messages', () => {
  assert.equal(reasonText('already_running'), 'a crawl is already running for this space');
  assert.match(reasonText('jira_not_configured'), /Jira project/);
  assert.match(reasonText('jira_failed'), /Jira did not create/);
  assert.match(reasonText('jira_link_not_saved'), /could not save the link/);
  assert.match(reasonText('nothing_to_analyze'), /already analyzed/);
  assert.match(reasonText('budget_exceeded'), /daily token budget/);
  assert.equal(reasonText('some_new_reason'), 'some new reason');
  assert.equal(reasonText(null), 'an unknown error occurred');
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage('plain text'), 'plain text');
  assert.equal(errorMessage(null), 'unknown error');
});

test('the verdict line counts what has a verdict, in a fixed order', () => {
  const line = verificationSummary([
    { status: 'rejected' },
    { status: 'verified' },
    { status: 'needs_reverification' },
    { status: 'verified' },
    { status: 'inferred' },
    { status: 'needs_verification' },
  ]);

  assert.equal(line, '2 verified · 1 needs re-verification · 1 rejected');
});

test('a page nobody has checked gets no verdict line, not "0 verified"', () => {
  assert.equal(verificationSummary([{ status: 'inferred' }, { status: 'needs_verification' }]), null);
  assert.equal(verificationSummary([]), null);
  assert.equal(verificationSummary(), null);
});

test('the verdict line pluralises re-verification and ignores unknown statuses', () => {
  assert.equal(
    verificationSummary([
      { status: 'needs_reverification' },
      { status: 'needs_reverification' },
      { status: 'something_new' },
    ]),
    '2 need re-verification',
  );
});

test('sameSpaceKeys compares the form against the saved selection case- and order-insensitively', () => {
  assert.equal(sameSpaceKeys(['SOLENYM', 'ENG'], ['eng', 'solenym']), true);
  assert.equal(sameSpaceKeys([], []), true);
  assert.equal(sameSpaceKeys(undefined, null), true, 'missing lists are the same empty selection');
  assert.equal(sameSpaceKeys(['solenym'], []), false);
  assert.equal(sameSpaceKeys(['solenym'], ['solenym', 'eng']), false);
  assert.equal(sameSpaceKeys(['solenym', 'solenym'], ['solenym']), true, 'duplicates are one space');
});
