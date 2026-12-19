import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import { MIGRATIONS } from '../../src/infrastructure/storage/sql/ddl.js';
import { SqlDocumentRepository } from '../../src/infrastructure/storage/sql/repositories/document-repository.js';
import { connect } from '../support/forge-sql-client.js';

/**
 * Runs the real repository against a real TiDB server (the engine behind Forge SQL) using a
 * document downloaded from a public site, so nothing here is hand-written fixture data.
 *
 *   DOCWIZ_SQL_URL=mysql://root@127.0.0.1:4000/docwiz_test npm run test:integration
 */
const SQL_URL = process.env.DOCWIZ_SQL_URL;
const skip = SQL_URL ? false : 'set DOCWIZ_SQL_URL to run against a live TiDB/MySQL server';

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1]).filter(Boolean);

const state = {};

before(async () => {
  if (!SQL_URL) return;

  const { pool, client } = await connect(SQL_URL, { database: 'docwiz_it_documents' });
  state.pool = pool;
  state.client = client;
  state.repository = new SqlDocumentRepository({ client });

  for (const table of [...tableNames].reverse()) {
    await client.executeRaw(`DROP TABLE IF EXISTS ${table}`);
  }
  for (const [, ddl] of MIGRATIONS) {
    await client.executeRaw(ddl);
  }

  const [bytes, provenance] = await Promise.all([
    readFile(new URL('../fixtures/external/adr-readme.md', import.meta.url)),
    readFile(new URL('../fixtures/external/provenance.json', import.meta.url), 'utf8'),
  ]);
  state.provenance = JSON.parse(provenance);
  state.text = bytes.toString('utf8');
  state.sha256 = createHash('sha256').update(bytes).digest('hex');

  state.document = {
    documentId: 'ext-adr-readme',
    sourceKind: 'page',
    containerId: null,
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'Architecture decision records — README',
    fileName: null,
    mimeType: null,
    byteSize: bytes.byteLength,
    tokenEstimate: Math.ceil(state.text.length / 4),
    currentVersion: 1,
    analyzedVersion: null,
    contentHash: state.sha256,
    snapshotRef: 'object-store://docwiz/ext-adr-readme/v1',
    indexState: 'pending',
    indexedAt: null,
    lastAnalyzedAt: null,
    updatedAt: new Date('2025-05-29T14:13:27Z'),
  };
});

after(async () => {
  await state.pool?.end();
});

test('the downloaded document is the one we recorded', { skip }, () => {
  assert.equal(state.text.length > 10_000, true, 'document looks truncated');
  assert.equal(state.sha256, state.provenance.sha256, 'fixture no longer matches its provenance');
  assert.equal(state.document.byteSize, state.provenance.bytes);
});

test('migrations create every table on a real server', { skip }, async () => {
  const rows = await state.client.executeRaw('SHOW TABLES');
  const created = rows.rows.map((row) => Object.values(row)[0]).sort();

  assert.deepEqual(created, [...tableNames].sort());
});

test('a real document is inserted and read back intact', { skip }, async () => {
  assert.equal(await state.repository.upsert(state.document), 'inserted');

  const stored = await state.repository.findById('ext-adr-readme');
  assert.equal(stored.title, state.document.title);
  assert.equal(stored.contentHash, state.provenance.sha256);
  assert.equal(stored.byteSize, state.provenance.bytes);
  assert.equal(stored.tokenEstimate, state.document.tokenEstimate);
  assert.equal(stored.indexState, 'pending');
  assert.equal(stored.indexedAt, null, 'NULL DATETIME must not become an Invalid Date');
  assert.equal(stored.updatedAt instanceof Date, true, 'mapper must hand the core a Date');
  assert.equal(stored.updatedAt.toISOString(), '2025-05-29T14:13:27.000Z');
});

test('re-indexing the same document updates it instead of duplicating it', { skip }, async () => {
  const changed = { ...state.document, title: 'Architecture decision records — README (v3.2.0)' };
  assert.equal(await state.repository.upsert(changed), 'updated');

  const rows = await state.client.executeRaw(
    "SELECT COUNT(*) AS total FROM documents WHERE document_id = 'ext-adr-readme'",
  );
  assert.equal(Number(rows.rows[0].total), 1);

  const stored = await state.repository.findById('ext-adr-readme');
  assert.equal(stored.title, changed.title);
  assert.equal(stored.contentHash, state.provenance.sha256, 'a full-row update keeps the hash');
});

test('markIndexed and markAnalyzed record what happened, in UTC', { skip }, async () => {
  const at = new Date('2026-12-17T09:30:00.000Z');
  await state.repository.markIndexed('ext-adr-readme', { version: 2, contentHash: state.sha256, at });
  await state.repository.markAnalyzed('ext-adr-readme', { version: 2, at });

  const stored = await state.repository.findById('ext-adr-readme');
  assert.equal(stored.indexState, 'indexed');
  assert.equal(stored.currentVersion, 2);
  assert.equal(stored.analyzedVersion, 2);
  assert.equal(stored.indexedAt.toISOString(), at.toISOString());
  assert.equal(stored.lastAnalyzedAt.toISOString(), at.toISOString());
});

test('listBySpace filters by state and respects the limit', { skip }, async () => {
  const second = {
    ...state.document,
    documentId: 'ext-adr-readme-2',
    title: 'Second copy',
    indexState: 'pending',
  };
  await state.repository.upsert(second);

  const indexed = await state.repository.listBySpace('solenym', { state: 'indexed' });
  assert.deepEqual(
    indexed.map((document) => document.documentId),
    ['ext-adr-readme'],
  );

  const all = await state.repository.listBySpace('solenym', { limit: 1 });
  assert.equal(all.length, 1, 'limit must reach the database');
});

test('countByState returns numbers, not Forge SQL strings', { skip }, async () => {
  const counts = await state.repository.countByState('solenym');
  assert.deepEqual(counts, { indexed: 1, pending: 1 });
  for (const value of Object.values(counts)) {
    assert.equal(typeof value, 'number');
  }
});

test('a duplicate insert is detected and converted into an update', { skip }, async () => {
  const renamed = {
    ...state.document,
    documentId: 'ext-adr-readme-2',
    title: 'Renamed on second write',
  };

  assert.equal(await state.repository.upsert(renamed), 'updated');

  const stored = await state.repository.findById('ext-adr-readme-2');
  assert.equal(stored.title, 'Renamed on second write');
});
