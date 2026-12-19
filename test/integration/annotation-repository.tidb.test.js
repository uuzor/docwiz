import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import { annotationId, annotationLinkId } from '../../src/core/ids.js';
import { hashQuote } from '../../src/core/quote.js';
import { MIGRATIONS } from '../../src/infrastructure/storage/sql/ddl.js';
import { SqlAnnotationRepository } from '../../src/infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../../src/infrastructure/storage/sql/repositories/document-repository.js';
import { connect } from '../support/forge-sql-client.js';

/**
 * Annotations anchored to sentences that really exist in the downloaded document, written to
 * a real TiDB server. Nothing here is invented: every span is checked against the source text.
 *
 *   DOCWIZ_SQL_URL=mysql://root@127.0.0.1:4000/docwiz_test npm run test:integration
 */
const SQL_URL = process.env.DOCWIZ_SQL_URL;
const skip = SQL_URL ? false : 'set DOCWIZ_SQL_URL to run against a live TiDB/MySQL server';

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1]).filter(Boolean);

/** Sentences taken verbatim from the ADR README, each a plausible thing to annotate. */
const QUOTES = [
  { text: 'captures an important architecture decision made along with its context and consequences', category: 'decision', priority: 'critical' },
  { text: 'How to start using ADRs with git', category: 'process', priority: 'medium' },
  { text: 'File name conventions for ADRs', category: 'requirement', priority: 'high' },
];

const state = {};

function buildAnnotation({ quote, category, priority, version, text }) {
  const spanStart = text.indexOf(quote.text);
  assert.notEqual(spanStart, -1, `quote not found in the downloaded document: ${quote.text}`);

  return {
    id: annotationId({
      documentId: 'ext-adr-readme',
      versionNumber: version,
      category,
      quoteHash: hashQuote(quote.text),
      spanStart,
    }),
    documentId: 'ext-adr-readme',
    versionNumber: version,
    category,
    priority,
    status: 'needs_verification',
    confidence: 0.88,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart,
    spanEnd: spanStart + quote.text.length,
    quoteHash: hashQuote(quote.text),
    quoteExcerpt: quote.text,
    authorAccountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2',
    authorSource: 'version_history',
    createdAt: new Date('2026-12-17T08:00:00.000Z'),
    supersededBy: null,
  };
}

before(async () => {
  if (!SQL_URL) return;

  const { pool, client } = await connect(SQL_URL, { database: 'docwiz_it_annotations' });
  state.pool = pool;
  state.client = client;
  state.annotations = new SqlAnnotationRepository({ client });
  state.documents = new SqlDocumentRepository({ client });

  for (const table of [...tableNames].reverse()) {
    await client.executeRaw(`DROP TABLE IF EXISTS ${table}`);
  }
  for (const [, ddl] of MIGRATIONS) {
    await client.executeRaw(ddl);
  }

  state.text = await readFile(new URL('../fixtures/external/adr-readme.md', import.meta.url), 'utf8');
  await state.documents.upsert({
    documentId: 'ext-adr-readme',
    sourceKind: 'page',
    containerId: null,
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'Architecture decision records — README',
    fileName: null,
    mimeType: null,
    byteSize: Buffer.byteLength(state.text),
    tokenEstimate: Math.ceil(state.text.length / 4),
    currentVersion: 1,
    analyzedVersion: null,
    contentHash: hashQuote(state.text),
    snapshotRef: null,
    indexState: 'indexed',
    indexedAt: new Date('2026-12-17T08:00:00.000Z'),
    lastAnalyzedAt: null,
    updatedAt: new Date('2026-12-17T08:00:00.000Z'),
  });

  state.v1 = QUOTES.map((quote) =>
    buildAnnotation({ quote, category: quote.category, priority: quote.priority, version: 1, text: state.text }),
  );
});

after(async () => {
  await state.pool?.end();
});

test('annotations are anchored to text that exists in the document', { skip }, async () => {
  for (const annotation of state.v1) {
    assert.equal(
      state.text.slice(annotation.spanStart, annotation.spanEnd),
      annotation.quoteExcerpt,
      'the stored span must select the quoted sentence',
    );
    assert.equal(await state.annotations.upsertAnalysis(annotation), 'inserted');
  }

  const stored = await state.annotations.findById(state.v1[0].id);
  assert.equal(stored.quoteExcerpt, state.v1[0].quoteExcerpt);
  assert.equal(stored.confidence, 0.88, 'DECIMAL comes back as a string and must be parsed');
  assert.equal(stored.priorityRank, 1);
  assert.equal(stored.createdAt.toISOString(), '2026-12-17T08:00:00.000Z');
});

test('listByDocument returns the most severe annotation first', { skip }, async () => {
  const list = await state.annotations.listByDocument('ext-adr-readme');
  assert.deepEqual(
    list.map((annotation) => annotation.priority),
    ['critical', 'high', 'medium'],
  );

  const filtered = await state.annotations.listByDocument('ext-adr-readme', { status: 'needs_verification' });
  assert.equal(filtered.length, 3);
});

test('countByPriority reports real totals in severity order', { skip }, async () => {
  const counts = await state.annotations.countByPriority('ext-adr-readme');
  assert.deepEqual(counts, { critical: 1, high: 1, medium: 1 });
  for (const value of Object.values(counts)) assert.equal(typeof value, 'number');
});

test('a verdict is stored as an event and projected onto the row', { skip }, async () => {
  const target = state.v1[0];
  const at = new Date('2026-12-17T09:15:00.000Z');

  assert.equal(
    await state.annotations.recordVerdict(target.id, {
      status: 'verified',
      actorAccountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2',
      at,
      note: 'matches the ADR definition',
    }),
    'changed',
  );

  const stored = await state.annotations.findById(target.id);
  assert.equal(stored.status, 'verified');

  const events = await state.annotations.listEvents(target.id);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'verified');
  assert.equal(events[0].actorKind, 'user');
  assert.equal(events[0].actorAccountId, '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2');
  assert.deepEqual(events[0].payload, { note: 'matches the ADR definition' });
  assert.equal(events[0].createdAt.toISOString(), at.toISOString());
});

test('replaying the same verdict does not duplicate the audit trail', { skip }, async () => {
  const target = state.v1[0];
  const at = new Date('2026-12-17T09:15:00.000Z');

  assert.equal(
    await state.annotations.recordVerdict(target.id, {
      status: 'verified',
      actorAccountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2',
      at,
    }),
    'unchanged',
  );

  assert.equal((await state.annotations.listEvents(target.id)).length, 1, 'one verdict, one event');
});

test('re-analysis of the same version refreshes fields but keeps the verdict', { skip }, async () => {
  const target = state.v1[0];
  const rerun = { ...target, confidence: 0.64, quoteExcerpt: target.quoteExcerpt };

  assert.equal(await state.annotations.upsertAnalysis(rerun), 'updated');

  const stored = await state.annotations.findById(target.id);
  assert.equal(stored.confidence, 0.64);
  assert.equal(stored.status, 'verified', 'a human verdict outlives a re-run');
});

test('a new version supersedes the old annotation without deleting its history', { skip }, async () => {
  const previous = state.v1[1];
  const next = buildAnnotation({
    quote: QUOTES[1],
    category: QUOTES[1].category,
    priority: QUOTES[1].priority,
    version: 2,
    text: state.text,
  });

  assert.equal(await state.annotations.upsertAnalysis(next), 'inserted');
  assert.equal(
    await state.annotations.supersede(previous.id, next.id, {
      at: new Date('2026-12-17T09:45:00.000Z'),
      reason: 'document version 2',
    }),
    true,
  );

  const old = await state.annotations.findById(previous.id);
  assert.equal(old.status, 'superseded');
  assert.equal(old.supersededBy, next.id);
  assert.equal(old.quoteExcerpt, previous.quoteExcerpt, 'the original row is intact');

  const events = await state.annotations.listEvents(previous.id);
  assert.deepEqual(events.map((event) => event.eventType), ['superseded']);
  assert.equal(events[0].actorKind, 'system');
  assert.deepEqual(events[0].payload, {
    supersededBy: next.id,
    reason: 'document version 2',
    changeKind: null,
    changedAtVersion: null,
  });
});

test('a superseded annotation no longer appears in the open queue', { skip }, async () => {
  const open = await state.annotations.listByDocument('ext-adr-readme', { status: 'needs_verification' });
  assert.equal(open.length, 2, 'only the current version stays in the queue');
  assert.equal(open.some((annotation) => annotation.status === 'superseded'), false);
});

test('searchBySpace returns only the analyzed version of active documents, with filters', { skip }, async () => {
  const at = new Date('2026-12-18T08:00:00.000Z');
  const baseDoc = {
    sourceKind: 'page',
    containerId: null,
    spaceKey: 'searchspace',
    spaceId: '9',
    title: 'Search doc',
    fileName: null,
    mimeType: null,
    byteSize: null,
    tokenEstimate: null,
    currentVersion: 2,
    analyzedVersion: 1,
    contentHash: null,
    snapshotRef: null,
    indexState: 'indexed',
    indexedAt: at,
    lastAnalyzedAt: at,
    updatedAt: at,
  };
  await state.documents.upsert({ ...baseDoc, documentId: 'search-doc' });
  await state.documents.upsert({ ...baseDoc, documentId: 'search-trashed', title: 'Trashed doc', indexState: 'trashed' });
  await state.documents.upsert({ ...baseDoc, documentId: 'search-other', spaceKey: 'otherspace', title: 'Other doc' });

  const make = (id, documentId, versionNumber, category, priority, status = 'inferred') => ({
    id,
    documentId,
    versionNumber,
    category,
    priority,
    status,
    confidence: 0.9,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart: 0,
    spanEnd: 5,
    quoteHash: hashQuote(id),
    quoteExcerpt: `quote for ${id}`,
    authorAccountId: null,
    authorSource: 'version_history',
    createdAt: at,
    supersededBy: null,
  });

  for (const annotation of [
    make('s1', 'search-doc', 1, 'risk', 'critical'),
    make('s2', 'search-doc', 1, 'decision', 'high'),
    make('s3', 'search-doc', 1, 'risk', 'critical', 'superseded'),
    make('s4', 'search-doc', 2, 'risk', 'critical'),
    make('s5', 'search-trashed', 1, 'risk', 'critical'),
    make('s6', 'search-other', 1, 'risk', 'critical'),
  ]) {
    await state.annotations.upsertAnalysis(annotation);
  }

  const all = await state.annotations.searchBySpace('searchspace');
  assert.deepEqual(all.map((entry) => entry.id), ['s1', 's2']);
  assert.equal(all[0].documentTitle, 'Search doc');
  assert.equal(all[0].spaceKey, 'searchspace');

  assert.deepEqual((await state.annotations.searchBySpace('searchspace', { category: 'risk' })).map((entry) => entry.id), ['s1']);
  assert.deepEqual((await state.annotations.searchBySpace('searchspace', { priority: 'high' })).map((entry) => entry.id), ['s2']);
  assert.deepEqual((await state.annotations.searchBySpace('searchspace', { limit: 1 })).map((entry) => entry.id), ['s1']);
  assert.deepEqual((await state.annotations.searchBySpace('searchspace', { limit: 1, offset: 1 })).map((entry) => entry.id), ['s2']);
  assert.deepEqual(await state.annotations.searchBySpace('nosuchspace'), []);

  const filteredCounts = await state.annotations.countBySpace('searchspace', { documentIds: ['search-doc'] });
  assert.equal(filteredCounts.total, 2);
  const noDocs = await state.annotations.countBySpace('searchspace', { documentIds: [] });
  assert.equal(noDocs.total, 0, 'an empty readable set never falls back to unfiltered totals');
});

test('a Jira handoff link is stored once with one linked audit event', { skip }, async () => {
  const target = state.v1[0];
  const linkId = annotationLinkId({
    annotationId: target.id,
    relation: 'tracked_by',
    targetType: 'jira_issue',
    targetId: 'ENG-42',
  });
  const at = new Date('2026-12-17T10:30:00.000Z');
  const link = {
    id: linkId,
    annotationId: target.id,
    relation: 'tracked_by',
    targetType: 'jira_issue',
    targetId: 'ENG-42',
    actorAccountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2',
    at,
    payload: { issueKey: 'ENG-42', url: 'https://example.atlassian.net/browse/ENG-42' },
  };

  assert.equal(await state.annotations.recordLink(link), 'inserted');
  assert.equal(await state.annotations.recordLink(link), 'existing', 'a replay converges on the same link');

  const links = await state.annotations.listLinks(target.id);
  assert.equal(links.filter((entry) => entry.targetId === 'ENG-42').length, 1);
  assert.equal(links[0].relation, 'tracked_by');
  assert.equal(links[0].createdAt.toISOString(), at.toISOString());

  const batch = await state.annotations.listLinksForAnnotations([target.id]);
  assert.ok(batch.some((entry) => entry.targetId === 'ENG-42'));

  const linkedEvents = (await state.annotations.listEvents(target.id)).filter((event) => event.eventType === 'linked');
  assert.equal(linkedEvents.length, 1);
  assert.equal(linkedEvents[0].payload.issueKey, 'ENG-42');
  assert.equal(linkedEvents[0].actorAccountId, link.actorAccountId);
  assert.equal(linkedEvents[0].actorKind, 'user');
  assert.equal(linkedEvents[0].createdAt.toISOString(), at.toISOString());
});

test('the database enforces the same primary key the analyzer derives', { skip }, async () => {
  const target = state.v1[2];
  const collision = await state.client.executeRaw(
    `SELECT COUNT(*) AS total FROM annotations WHERE id = '${target.id}'`,
  );
  assert.equal(Number(collision.rows[0].total), 1, 'deterministic ids must not create siblings');
});
