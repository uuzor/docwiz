import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildAnnotationView } from '../src/core/annotation-view.js';

const annotation = (overrides) => ({
  id: overrides.id ?? 'a',
  versionNumber: 3,
  category: 'risk',
  priority: 'medium',
  status: 'inferred',
  quoteExcerpt: 'text',
  spanStart: 10,
  spanEnd: 20,
  authorAccountId: '712020:bb22',
  authorSource: 'version_history',
  createdAt: new Date('2026-12-17T09:00:00.000Z'),
  ...overrides,
});

test('confidence reaches the view, so the macro can show how sure the model was', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3 },
    annotations: [annotation({ id: 'a', confidence: 0.72 })],
  });

  assert.equal(view.annotations[0].confidence, 0.72);
});

test('a legacy finding without confidence reports null rather than zero', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3 },
    annotations: [annotation({ id: 'a', confidence: undefined })],
  });

  assert.equal(view.annotations[0].confidence, null);
});

test('a linked Jira issue travels with the annotation view', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3 },
    annotations: [annotation({ id: 'a' })],
    links: [
      {
        id: 'link-1',
        annotationId: 'a',
        relation: 'tracked_by',
        targetType: 'jira_issue',
        targetId: 'ENG-42',
        createdAt: new Date('2026-12-18T10:00:00.000Z'),
      },
    ],
  });

  assert.deepEqual(view.annotations[0].linkedIssues, [
    { id: 'link-1', key: 'ENG-42', relation: 'tracked_by', createdAt: '2026-12-18T10:00:00.000Z' },
  ]);
});

test('a document that was never analyzed says so instead of showing an empty list', () => {
  const view = buildAnnotationView({ document: { analyzedVersion: null }, annotations: [] });

  assert.equal(view.status, 'not_analyzed');
  assert.deepEqual(view.annotations, []);
});

test('a missing document row is treated the same as an unanalyzed one', () => {
  assert.equal(buildAnnotationView({ document: null, annotations: [] }).status, 'not_analyzed');
});

test('only the analyzed version is shown, so stale findings never render', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3, title: 'Brief' },
    annotations: [annotation({ id: 'old', versionNumber: 2 }), annotation({ id: 'current', versionNumber: 3 })],
  });

  assert.deepEqual(
    view.annotations.map((item) => item.id),
    ['current'],
  );
});

test('superseded annotations are hidden even when the version matches', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3 },
    annotations: [annotation({ id: 'gone', status: 'superseded' })],
  });

  assert.equal(view.status, 'empty');
});

test('the most severe annotation comes first, then document order', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3 },
    annotations: [
      annotation({ id: 'low', priority: 'low', spanStart: 5 }),
      annotation({ id: 'critical', priority: 'critical', spanStart: 90 }),
      annotation({ id: 'high', priority: 'high', spanStart: 40 }),
    ],
  });

  assert.deepEqual(
    view.annotations.map((item) => item.id),
    ['critical', 'high', 'low'],
  );
  assert.deepEqual(view.counts, { critical: 1, high: 1, low: 1 });
});

test('dates leave the view as ISO strings so they survive the resolver boundary', () => {
  const view = buildAnnotationView({ document: { analyzedVersion: 3 }, annotations: [annotation({})] });

  assert.equal(view.annotations[0].createdAt, '2026-12-17T09:00:00.000Z');
  assert.equal(view.annotations[0].authorAccountId, '712020:bb22');
});

test('a page edited after analysis is marked stale, and still shows the analyzed version', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 3, currentVersion: 5 },
    annotations: [annotation({})],
  });

  assert.equal(view.stale, true);
  assert.equal(view.currentVersion, 5);
  assert.equal(view.analyzedVersion, 3);
  assert.equal(view.annotations.length, 1, 'the findings describe text the reader can still see');
});

test('a page at the analyzed version is not stale', () => {
  const view = buildAnnotationView({ document: { analyzedVersion: 3, currentVersion: 3 }, annotations: [annotation({})] });
  assert.equal(view.stale, false);
});

test('a resolved verdict is carried through, and machine statuses default to none', () => {
  const withVerdict = buildAnnotationView({
    document: { analyzedVersion: 3 },
    annotations: [annotation({ status: 'verified' })],
    verdicts: { a: { actorAccountId: '712020:verifier', at: new Date('2026-12-18T10:00:00.000Z') } },
  });
  assert.deepEqual(withVerdict.annotations[0].verdict, {
    actorAccountId: '712020:verifier',
    at: '2026-12-18T10:00:00.000Z',
  });

  const machine = buildAnnotationView({ document: { analyzedVersion: 3 }, annotations: [annotation({})] });
  assert.equal(machine.annotations[0].verdict, null);
});

test('an unanalyzed page is never stale, even when the versions disagree', () => {
  const view = buildAnnotationView({ document: { analyzedVersion: null, currentVersion: 7 }, annotations: [] });
  assert.equal(view.stale, false);
  assert.equal(view.currentVersion, null);
});

test('sensitivity comes from the page labels, and is absent when no label matches', () => {
  const labelled = buildAnnotationView({
    document: { analyzedVersion: 3, labels: ['confidential', 'draft'] },
    annotations: [annotation({ id: 'a' })],
  });

  assert.deepEqual(labelled.sensitivity, { level: 'confidential', label: 'confidential' });

  const unlabelled = buildAnnotationView({
    document: { analyzedVersion: 3, labels: ['internal'] },
    annotations: [annotation({ id: 'a' })],
  });

  assert.equal(unlabelled.sensitivity, null);
});

test('each finding carries the version it was read from, for the editor line', () => {
  const view = buildAnnotationView({
    document: { analyzedVersion: 4, title: 'Brief' },
    annotations: [annotation({ id: 'a', versionNumber: 4 })],
  });

  assert.equal(view.annotations[0].versionNumber, 4);
});
