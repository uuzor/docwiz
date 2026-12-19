import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { MIGRATIONS } from '../../src/infrastructure/storage/sql/ddl.js';
import { SqlConfigRepository } from '../../src/infrastructure/storage/sql/repositories/config-repository.js';
import { SqlJobRepository } from '../../src/infrastructure/storage/sql/repositories/job-repository.js';
import { connect } from '../support/forge-sql-client.js';

/**
 * The dedupe is a primary-key conflict, so it is only proven by a server that actually raises
 * one. The reclaim path depends on the same duplicate-key error, which makes this the one place
 * that can catch a wrong error code.
 */
const SQL_URL = process.env.DOCWIZ_SQL_URL;
const skip = SQL_URL ? false : 'set DOCWIZ_SQL_URL to run against a live TiDB/MySQL server';

const tableNames = MIGRATIONS.map(([, ddl]) => ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1]).filter(Boolean);
const AT = new Date('2026-12-17T09:30:00.000Z');

const state = {};

before(async () => {
  if (!SQL_URL) return;

  const { pool, client } = await connect(SQL_URL, { database: 'docwiz_it_jobs' });
  state.pool = pool;
  state.jobs = new SqlJobRepository({ client });
  state.config = new SqlConfigRepository({ client });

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

test('two deliveries of the same event: only one caller wins the claim', { skip }, async () => {
  const job = { jobId: 'job-dup-1', kind: 'analysis', documentId: '4063482', requestedBy: 'acc-1', at: AT };

  assert.equal(await state.jobs.claim(job), true);
  assert.equal(await state.jobs.claim(job), false, 'the duplicate event must not reach the model');

  const stored = await state.jobs.findById('job-dup-1');
  assert.equal(stored.state, 'queued');
  assert.equal(stored.attempts, 1);
});

test('a failed job is reclaimable and its attempt count advances', { skip }, async () => {
  const job = { jobId: 'job-retry-1', kind: 'analysis', documentId: '4063482', at: AT };
  await state.jobs.claim(job);
  await state.jobs.finish('job-retry-1', 'failed', AT, 'ANALYSIS_FAILED');

  assert.equal(await state.jobs.claim(job), true, 'a failure must not block the next edit');

  const stored = await state.jobs.findById('job-retry-1');
  assert.equal(stored.state, 'queued');
  assert.equal(stored.attempts, 2);
  assert.equal(stored.errorCode, null);
  assert.equal(stored.finishedAt, null);
});

test('a succeeded job is not reclaimable', { skip }, async () => {
  const job = { jobId: 'job-done-1', kind: 'analysis', documentId: '4063482', at: AT };
  await state.jobs.claim(job);
  await state.jobs.markRunning('job-done-1', AT);
  await state.jobs.finish('job-done-1', 'succeeded', AT, null);

  assert.equal(await state.jobs.claim(job), false);

  const stored = await state.jobs.findById('job-done-1');
  assert.equal(stored.state, 'succeeded');
  assert.equal(stored.finishedAt.toISOString(), AT.toISOString());
});

test('the exclude list round-trips and is overwritten in place', { skip }, async () => {
  assert.equal(await state.config.get('excluded_spaces'), null);

  assert.equal(await state.config.set('excluded_spaces', '["ARCHIVE"]', AT), 'inserted');
  assert.equal(await state.config.get('excluded_spaces'), '["ARCHIVE"]');

  assert.equal(await state.config.set('excluded_spaces', '["ARCHIVE","HR"]', AT), 'updated');
  assert.equal(await state.config.get('excluded_spaces'), '["ARCHIVE","HR"]');
});
