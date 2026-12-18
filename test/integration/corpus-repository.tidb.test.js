import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { MIGRATIONS } from '../../src/infrastructure/storage/sql/ddl.js';
import { MAX_BLOCK_TEXT, SqlCorpusRepository } from '../../src/infrastructure/storage/sql/repositories/corpus-repository.js';
import { SqlSpaceRepository } from '../../src/infrastructure/storage/sql/repositories/space-repository.js';
import { connect } from '../support/forge-sql-client.js';

/**
 * The corpus layer against a real MySQL/TiDB server: replace-on-reindex, the block column width,
 * version history that converges on a retry, and the crawl claim that has to survive two schedules
 * overlapping.
 *
 *   DOCWIZ_SQL_URL=mysql://root@127.0.0.1:4006/docwiz_test npm run test:integration
 */
const SQL_URL = process.env.DOCWIZ_SQL_URL;
const skip = SQL_URL ? false : 'set DOCWIZ_SQL_URL to run against a live TiDB/MySQL server';

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]);

const state = {};
const AT = new Date('2026-12-18T09:00:00.000Z');

before(async () => {
  if (!SQL_URL) return;

  const { pool, client } = await connect(SQL_URL, { database: 'docwiz_it_corpus' });
  state.pool = pool;
  state.corpus = new SqlCorpusRepository({ client });
  state.spaces = new SqlSpaceRepository({ client });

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

const block = (id, ordinal, text, overrides = {}) => ({
  id,
  ordinal,
  kind: 'paragraph',
  start: ordinal * 100,
  end: ordinal * 100 + text.length,
  text,
  charCount: text.length,
  fingerprint: 'f'.repeat(64),
  entities: [],
  ...overrides,
});

test('a version is written with its blocks and links, in order', { skip }, async () => {
  const written = await state.corpus.replaceDocumentVersion({
    documentId: '8200005',
    versionNumber: 3,
    blocks: [block('b1', 0, 'Decision'), block('b2', 1, 'We adopt the managed search service.')],
    links: [{ id: 'link-1', targetDocumentId: '8200001', targetTitle: 'ADR-009', relation: 'references', resolved: true }],
  });

  assert.deepEqual(written, { blocks: 2, links: 1 });

  const blocks = await state.corpus.listBlocks('8200005', 3);
  assert.deepEqual(blocks.map((row) => row.id), ['b1', 'b2']);
  assert.equal(blocks[1].text, 'We adopt the managed search service.');

  const links = await state.corpus.listLinks('8200005', 3);
  assert.equal(links[0].targetDocumentId, '8200001');
  assert.equal(links[0].resolved, true, 'a tinyint comes back as a boolean');
});

test('re-indexing a version replaces its rows instead of doubling them', { skip }, async () => {
  await state.corpus.replaceDocumentVersion({
    documentId: '8200005',
    versionNumber: 3,
    blocks: [block('b1', 0, 'Decision, revised')],
    links: [],
  });

  const blocks = await state.corpus.listBlocks('8200005', 3);
  assert.equal(blocks.length, 1, 'the previous blocks are gone');
  assert.equal(blocks[0].text, 'Decision, revised');
  assert.deepEqual(await state.corpus.listLinks('8200005', 3), [], 'and so are its links');
});

test('a long block is cut at the column width while char_count keeps the truth', { skip }, async () => {
  const long = 'word '.repeat(1200).trim();
  await state.corpus.replaceDocumentVersion({
    documentId: '8200006',
    versionNumber: 1,
    blocks: [block('b1', 0, long, { charCount: long.length })],
    links: [],
  });

  const [stored] = await state.corpus.listBlocks('8200006', 1);
  assert.equal(stored.text.length, MAX_BLOCK_TEXT);
  assert.equal(stored.charCount, long.length, 'the reader can tell the block was cut');
});

test('entities survive the JSON round trip', { skip }, async () => {
  const entities = [{ kind: 'money', text: '$60,000', start: 0, end: 7, value: { currency: 'USD', amount: 60000 } }];
  await state.corpus.replaceDocumentVersion({
    documentId: '8200007',
    versionNumber: 1,
    blocks: [block('b1', 0, '$60,000', { entities })],
    links: [],
  });

  const [stored] = await state.corpus.listBlocks('8200007', 1);
  assert.deepEqual(stored.entities, entities);
});

test('a version history row converges on a retry and reads back newest first', { skip }, async () => {
  const version = {
    documentId: '8200005',
    versionNumber: 3,
    author: { accountId: '712020:author', displayName: 'Dana Okafor' },
    authorSource: 'version_history',
    createdAt: AT,
    contentHash: 'a'.repeat(64),
  };

  assert.deepEqual(await state.corpus.recordVersion(version), { inserted: true });
  assert.deepEqual(await state.corpus.recordVersion({ ...version, contentHash: 'b'.repeat(64) }), { inserted: false });
  await state.corpus.recordVersion({ ...version, versionNumber: 4, createdAt: new Date('2026-12-19T09:00:00.000Z') });

  const versions = await state.corpus.listVersions('8200005');
  assert.deepEqual(versions.map((row) => row.versionNumber), [4, 3]);
  assert.equal(versions[1].contentHash, 'b'.repeat(64), 'the retry updated rather than duplicated');
  assert.equal(versions[0].authorAccountId, '712020:author');
});

test('the first crawl claims a space and a second one is refused while the first is fresh', { skip }, async () => {
  const first = await state.spaces.claimRun({ spaceKey: 'solenym', spaceId: '4063244', at: AT, staleAfterMs: 30 * 60 * 1000 });
  assert.equal(first.claimed, true);
  assert.equal(first.resumed, false);

  const second = await state.spaces.claimRun({
    spaceKey: 'solenym',
    at: new Date(AT.getTime() + 60 * 1000),
    staleAfterMs: 30 * 60 * 1000,
  });
  assert.equal(second.claimed, false);
  assert.equal(second.reason, 'already_running');
});

test('a dead run is claimable again, and it resumes with the count it had', { skip }, async () => {
  await state.spaces.progress({ spaceKey: 'solenym', documentsIndexed: 7, at: AT });

  const resumed = await state.spaces.claimRun({
    spaceKey: 'solenym',
    at: new Date(AT.getTime() + 60 * 60 * 1000),
    staleAfterMs: 30 * 60 * 1000,
  });

  assert.equal(resumed.claimed, true);
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.documentsIndexed, 7);
});

test('progress stores an absolute count and completion records the full run', { skip }, async () => {
  await state.spaces.progress({ spaceKey: 'solenym', documentsIndexed: 42, at: AT });
  assert.equal((await state.spaces.get('solenym')).documentsIndexed, 42);

  await state.spaces.finish({ spaceKey: 'solenym', at: AT, state: 'complete' });
  const space = await state.spaces.get('solenym');
  assert.equal(space.state, 'idle');
  assert.equal(space.lastRunState, 'complete');
  assert.equal(space.lastFullRun.getTime(), AT.getTime());
});

test('a partial run keeps the last full run it had', { skip }, async () => {
  await state.spaces.finish({ spaceKey: 'solenym', at: new Date(AT.getTime() + 60_000), state: 'partial', error: '1 page(s) failed' });
  const space = await state.spaces.get('solenym');

  assert.equal(space.lastRunState, 'partial');
  assert.equal(space.lastError, '1 page(s) failed');
  assert.equal(space.lastFullRun.getTime(), AT.getTime(), 'a partial run is not a full one');
});
