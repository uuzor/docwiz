import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { MIGRATIONS } from '../../src/infrastructure/storage/sql/ddl.js';
import { SqlDocumentRepository } from '../../src/infrastructure/storage/sql/repositories/document-repository.js';
import { SqlLlmUsageRepository } from '../../src/infrastructure/storage/sql/repositories/llm-usage-repository.js';
import { connect } from '../support/forge-sql-client.js';

/**
 * The ledger's per-space sum joins `documents` for the space key, which only a real
 * server proves: the fake-client unit test pins the query shape, this pins that the
 * join, the day window and the duplicate-key convergence behave on a real server.
 */
const SQL_URL = process.env.DOCWIZ_SQL_URL;
const skip = SQL_URL ? false : 'set DOCWIZ_SQL_URL to run against a live TiDB/MySQL server';

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1]).filter(Boolean);
const AT = new Date('2026-12-17T09:30:00.000Z');

const state = {};

function document(documentId, spaceKey) {
  return {
    documentId,
    sourceKind: 'page',
    containerId: null,
    spaceKey,
    spaceId: '32901',
    title: `Page ${documentId}`,
    fileName: null,
    mimeType: null,
    byteSize: null,
    tokenEstimate: null,
    currentVersion: 1,
    analyzedVersion: 1,
    contentHash: null,
    snapshotRef: null,
    indexState: 'indexed',
    indexedAt: AT,
    lastAnalyzedAt: AT,
    updatedAt: AT,
  };
}

function usage(id, documentId, tokensIn, tokensOut, at) {
  return { id, documentId, model: 'claude-haiku-5-5', tokensIn, tokensOut, credits: 0, outcome: 'ok', at };
}

before(async () => {
  if (!SQL_URL) return;

  const { pool, client } = await connect(SQL_URL, { database: 'docwiz_it_llm_usage' });
  state.pool = pool;
  state.usage = new SqlLlmUsageRepository({ client });
  state.documents = new SqlDocumentRepository({ client });

  for (const table of [...tableNames].reverse()) {
    await client.executeRaw(`DROP TABLE IF EXISTS ${table}`);
  }
  for (const [, ddl] of MIGRATIONS) {
    await client.executeRaw(ddl);
  }

  await state.documents.upsert(document('4063482', 'solenym'));
  await state.documents.upsert(document('4063999', 'archive'));
});

after(async () => {
  await state.pool?.end();
});

test('a retried recording of the same call converges on one row', { skip }, async () => {
  const row = usage('11111111-1111-5111-8111-111111111111', '4063482', 100, 50, AT);

  assert.equal(await state.usage.record(row), 'written');
  assert.equal(await state.usage.record({ ...row, tokensIn: 999 }), 'already-recorded');
});

test('the per-space sum counts only that space and that UTC day', { skip }, async () => {
  await state.usage.record(usage('22222222-2222-5222-8222-222222222222', '4063482', 200, 0, new Date('2026-12-17T10:15:00.000Z')));
  await state.usage.record(usage('33333333-3333-5333-8333-333333333333', '4063482', 999, 0, new Date('2026-12-16T09:30:00.000Z')));
  await state.usage.record(usage('44444444-4444-5444-8444-444444444444', '4063999', 777, 0, AT));

  const total = await state.usage.sumTokensForSpaceOnDay('solenym', { dayStart: AT });
  assert.equal(total, 350, '100+50 and 200 from 2026-12-17; yesterday and the other space excluded');
  assert.equal(typeof total, 'number');

  assert.equal(await state.usage.sumTokensForSpaceOnDay('archive', { dayStart: AT }), 777);
  assert.equal(
    await state.usage.sumTokensForSpaceOnDay('solenym', { dayStart: new Date('2026-12-18T00:00:00.000Z') }),
    0,
  );
});

test('tokensBySpaceForDay returns the same day totals grouped by space', { skip }, async () => {
  const totals = await state.usage.tokensBySpaceForDay({ dayStart: AT });

  assert.deepEqual(totals, { solenym: 350, archive: 777 });
  assert.deepEqual(await state.usage.tokensBySpaceForDay({ dayStart: new Date('2026-12-18T00:00:00.000Z') }), {});
});
