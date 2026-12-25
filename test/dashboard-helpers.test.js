import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dateLabel, day, pageUrl, percent, short, urgencyLabel } from '../src/frontend/main-ui-kit/dashboard/format.js';
import {
  CATEGORY_OPTIONS,
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  findingsCaption,
  sortFindings,
} from '../src/frontend/main-ui-kit/dashboard/findings.js';

const finding = (overrides) => ({ id: 'a', priority: 'medium', documentTitle: 'Page', createdAt: '2026-01-01', ...overrides });

test('worst-first keeps the server order instead of re-sorting', () => {
  const rows = [finding({ id: '1', priority: 'critical' }), finding({ id: '2', priority: 'low' })];

  assert.equal(sortFindings(rows, 'worst'), rows, 'the same array: nothing to reorder');
});

test('newest sorts by creation date, newest first', () => {
  const rows = [
    finding({ id: 'old', createdAt: '2026-01-01T00:00:00Z' }),
    finding({ id: 'new', createdAt: '2026-03-01T00:00:00Z' }),
  ];

  assert.deepEqual(sortFindings(rows, 'newest').map((row) => row.id), ['new', 'old']);
  assert.deepEqual(rows.map((row) => row.id), ['old', 'new'], 'the input is not mutated');
});

test('page order is title, then severity, then date', () => {
  const rows = [
    finding({ id: 'b-low', documentTitle: 'Beta', priority: 'low' }),
    finding({ id: 'a-low', documentTitle: 'Alpha', priority: 'low' }),
    finding({ id: 'a-critical', documentTitle: 'Alpha', priority: 'critical' }),
    finding({ id: 'untitled', documentTitle: null, priority: 'high' }),
  ];

  assert.deepEqual(
    sortFindings(rows, 'page').map((row) => row.id),
    ['untitled', 'a-critical', 'a-low', 'b-low'],
    'a missing title sorts as empty text rather than crashing',
  );
});

test('a row without a date still sorts instead of producing NaN', () => {
  const rows = [finding({ id: 'dated', createdAt: '2026-02-01' }), finding({ id: 'undated', createdAt: null })];

  assert.deepEqual(sortFindings(rows, 'newest').map((row) => row.id), ['dated', 'undated']);
});

test('status options hide the internal states a reader cannot act on', () => {
  const values = STATUS_OPTIONS.map((option) => option.value);

  assert.ok(!values.includes('inferred'), 'inferred is shown as needs review, not as its own filter');
  assert.ok(!values.includes('superseded'), 'superseded rows are not returned to the dashboard');
  assert.ok(values.includes('needs_verification'));
  assert.ok(values.includes('needs_reverification'));
});

test('filter options are labelled objects the Select can consume', () => {
  for (const option of [...PRIORITY_OPTIONS, ...CATEGORY_OPTIONS, ...STATUS_OPTIONS]) {
    assert.equal(typeof option.value, 'string');
    assert.equal(typeof option.label, 'string');
    assert.ok(option.label.length > 0);
  }
  assert.deepEqual(PRIORITY_OPTIONS.map((option) => option.value), ['critical', 'high', 'medium', 'low']);
});

test('short truncates with an ellipsis and leaves everything else alone', () => {
  assert.equal(short('abc', 10), 'abc');
  assert.equal(short('abcdefghij', 5), 'abcd…');
  assert.equal(short('x'.repeat(90)).length, 90, 'the default cap is 90 and a full string is untouched');
  assert.equal(short(null), '');
  assert.equal(short(undefined), '');
});

test('percent rounds and refuses to invent a number', () => {
  assert.equal(percent(0.834), '83%');
  assert.equal(percent(0), '0%');
  assert.equal(percent(null), '—');
  assert.equal(percent('0.5'), '—');
  assert.equal(percent(Number.NaN), '—');
});

test('day shows the date part only', () => {
  assert.equal(day('2026-12-18T15:44:19.803Z'), '2026-12-18');
  assert.equal(day(null), '—');
});

test('pageUrl builds a space URL and gives up without a site', () => {
  assert.equal(
    pageUrl('https://one-atlas-magy.atlassian.net/wiki/', 'solenym', '4063482'),
    'https://one-atlas-magy.atlassian.net/wiki/spaces/solenym/pages/4063482',
  );
  // A bare origin is what some Forge surfaces hand back; the /wiki prefix is added once, so the
  // dashboard link and the Jira task link cannot disagree.
  assert.equal(
    pageUrl('https://one-atlas-magy.atlassian.net', 'solenym', '4063482'),
    'https://one-atlas-magy.atlassian.net/wiki/spaces/solenym/pages/4063482',
  );
  assert.equal(
    pageUrl('https://one-atlas-magy.atlassian.net/wiki', 'solenym', '4063482'),
    'https://one-atlas-magy.atlassian.net/wiki/spaces/solenym/pages/4063482',
  );
  assert.equal(pageUrl(null, 'solenym', '4063482'), null);
});

test('the caption survives a null payload and explains hidden rows', () => {
  assert.equal(findingsCaption({ data: null }), '', 'the first render has no dashboard data yet');

  const hidden = findingsCaption({ data: { spaceKey: 'S' }, shown: 3, hidden: 9, total: 12 });
  assert.match(hidden, /Showing 3 critical and high/);
  assert.match(hidden, /9 medium and low are counted but not listed/);

  const filtered = findingsCaption({ data: { spaceKey: 'S' }, filtersActive: true, shown: 4, total: 12 });
  assert.match(filtered, /Showing 4 matching findings out of 12 recorded in S/);

  const truncated = findingsCaption({ data: { spaceKey: 'S', findingsTruncated: true }, shown: 50, total: 120 });
  assert.match(truncated, /filter to narrow the list/);
});

test('the urgency line names the notice deadline when the quote has one', () => {
  const due = {
    text: '14 February 2027',
    iso: '2027-02-14',
    daysLeft: 59,
    overdue: false,
    notice: { days: 30, iso: '2027-01-15', daysLeft: 29, overdue: false },
  };

  assert.deepEqual(urgencyLabel(due), { text: 'notice by 15 Jan 2027 · 29 days left', overdue: false });
  assert.equal(dateLabel('2027-01-15'), '15 Jan 2027');
  assert.equal(dateLabel(null), null);
});

test('without a notice period the urgency line is the date itself', () => {
  const due = { text: 'Q1 2024', iso: '2024-03-31', daysLeft: -991, overdue: true, notice: null };

  assert.deepEqual(urgencyLabel(due), { text: 'Q1 2024 · overdue 991 days', overdue: true });
  assert.equal(urgencyLabel(null), null);
});
