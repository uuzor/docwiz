import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import { annotationId } from '../../src/core/ids.js';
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

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]);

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
  assert.deepEqual(events[0].payload, { supersededBy: next.id, reason: 'document version 2' });
});

test('a superseded annotation no longer appears in the open queue', { skip }, async () => {
  const open = await state.annotations.listByDocument('ext-adr-readme', { status: 'needs_verification' });
  assert.equal(open.length, 2, 'only the current version stays in the queue');
  assert.equal(open.some((annotation) => annotation.status === 'superseded'), false);
});

test('the database enforces the same primary key the analyzer derives', { skip }, async () => {
  const target = state.v1[2];
  const collision = await state.client.executeRaw(
    `SELECT COUNT(*) AS total FROM annotations WHERE id = '${target.id}'`,
  );
  assert.equal(Number(collision.rows[0].total), 1, 'deterministic ids must not create siblings');
});
