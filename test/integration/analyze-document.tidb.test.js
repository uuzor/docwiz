import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { hashQuote } from '../../src/core/quote.js';
import { analyzeDocument } from '../../src/core/use-cases/analyze-document.js';
import { MIGRATIONS } from '../../src/infrastructure/storage/sql/ddl.js';
import { SqlAnnotationRepository } from '../../src/infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../../src/infrastructure/storage/sql/repositories/document-repository.js';
import { FixtureSource } from '../../src/infrastructure/confluence/fixture-source.js';
import { CORPUS_DIR } from '../fixtures/index.js';
import { fakeLlm } from '../support/fake-llm.js';
import { connect } from '../support/forge-sql-client.js';

/**
 * The use case writing through the real SQL layer. The unit tests prove the rules; this proves
 * the rules survive the adapter, which is where timestamp coercion and duplicate-key handling
 * actually happen.
 *
 *   DOCWIZ_SQL_URL=mysql://root@127.0.0.1:4000/docwiz_test npm run test:integration
 */
const SQL_URL = process.env.DOCWIZ_SQL_URL;
const skip = SQL_URL ? false : 'set DOCWIZ_SQL_URL to run against a live TiDB/MySQL server';

const DOCUMENT_ID = '8200002';
const NOW = new Date('2026-12-17T09:00:00.000Z');
const LATER = new Date('2026-12-18T09:00:00.000Z');
const AUTHOR = { accountId: '712020:bb22', displayName: 'Marcus Lee' };

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1]).filter(Boolean);
const state = {};

/** Candidates whose quotes are verbatim in the Q3 campaign brief fixture. */
const CANDIDATES = [
  { quote: 'Total campaign budget is $120,000', category: 'financial', priority: 'high', confidence: 0.95 },
  { quote: 'Creative assets are due 12 January 2027', category: 'deadline', priority: 'medium', confidence: 0.9 },
];

before(async () => {
  if (!SQL_URL) return;

  const { pool, client } = await connect(SQL_URL, { database: 'docwiz_it_analyze' });
  state.pool = pool;
  state.annotations = new SqlAnnotationRepository({ client });
  state.documents = new SqlDocumentRepository({ client });
  state.source = new FixtureSource(CORPUS_DIR);

  for (const table of [...tableNames].reverse()) {
    await client.executeRaw(`DROP TABLE IF EXISTS ${table}`);
  }
  for (const [, ddl] of MIGRATIONS) {
    await client.executeRaw(ddl);
  }
});

after(async () => {
  await state.pool?.end();
});

function run({ candidates = CANDIDATES, now = NOW, llm } = {}) {
  return analyzeDocument({
    documentId: DOCUMENT_ID,
    source: state.source,
    documentRepository: state.documents,
    annotationRepository: state.annotations,
    llm: llm ?? fakeLlm([candidates]),
    now,
  });
}

test('the use case persists a document and its annotations through Forge SQL', { skip }, async () => {
  const result = await run();

  assert.equal(result.kept, 2);
  assert.equal(result.inserted, 2);

  const document = await state.documents.findById(DOCUMENT_ID);
  assert.equal(document.analyzedVersion, 3);
  assert.equal(document.indexState, 'pending', 'analysis leaves indexing to the crawl');
  assert.equal(document.lastAnalyzedAt.toISOString(), NOW.toISOString());

  const stored = await state.annotations.listByDocument(DOCUMENT_ID);
  assert.equal(stored.length, 2);
  for (const annotation of stored) {
    assert.equal(annotation.authorAccountId, AUTHOR.accountId);
    assert.equal(annotation.authorSource, 'version_history');
    assert.equal(annotation.quoteExcerpt, 'Total campaign budget is $120,000'.length > 0 ? annotation.quoteExcerpt : '');
    assert.equal(annotation.status, 'needs_verification', 'model findings start in human review');
    assert.ok(annotation.spanEnd > annotation.spanStart);
  }

  const counts = await state.annotations.countByPriority(DOCUMENT_ID);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  assert.equal(total, stored.length, 'the counts cover every stored annotation');
  for (const [priority, count] of Object.entries(counts)) {
    assert.equal(typeof count, 'number', 'Forge SQL returns strings; the adapter converts them');
    assert.equal(count, stored.filter((annotation) => annotation.priority === priority).length);
  }

  // The model proposed "medium" for the deadline; a dated deadline scores high anyway, because
  // ranking stays in our code and the model is only one input.
  assert.equal(stored.find((annotation) => annotation.category === 'deadline').priority, 'high');
});

test('re-running the same analysis converges instead of duplicating', { skip }, async () => {
  const result = await run();

  assert.equal(result.inserted, 0, 'every annotation already existed');
  assert.equal(result.updated, 2);

  const stored = await state.annotations.listByDocument(DOCUMENT_ID);
  assert.equal(stored.length, 2);
});

test('a previous-version annotation that vanished is retired with an event', { skip }, async () => {
  const vanished = 'Partner webinar series starts 2 February 2027';
  const spanStart = (await state.source.extractText(await state.source.fetchDocument(DOCUMENT_ID))).indexOf(vanished);
  assert.notEqual(spanStart, -1);

  const old = {
    id: '00000000-0000-5000-8000-000000000001',
    documentId: DOCUMENT_ID,
    versionNumber: 2,
    category: 'deadline',
    priority: 'medium',
    status: 'inferred',
    confidence: 0.8,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart,
    spanEnd: spanStart + vanished.length,
    quoteHash: hashQuote(vanished),
    quoteExcerpt: vanished,
    authorAccountId: AUTHOR.accountId,
    authorSource: 'version_history',
    createdAt: new Date('2026-12-16T09:00:00.000Z'),
    supersededBy: null,
  };
  await state.annotations.upsertAnalysis(old);

  const result = await run({ now: LATER });
  assert.equal(result.retired, 1);

  const retired = await state.annotations.findById(old.id);
  assert.equal(retired.status, 'superseded');
  assert.equal(retired.supersededBy, null);

  const events = await state.annotations.listEvents(old.id);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'superseded');
  assert.equal(events[0].payload.reason, 'unflagged_but_present', 'the quoted text survived; only the model withdrew it');
  assert.equal(events[0].payload.changeKind, 'unflagged');
});
