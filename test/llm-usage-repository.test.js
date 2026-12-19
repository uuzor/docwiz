import assert from 'node:assert/strict';
import { test } from 'node:test';

import { llmUsageId } from '../src/core/ids.js';
import {
  InMemoryDocumentRepository,
  InMemoryLlmUsageRepository,
} from '../src/infrastructure/memory/repositories.js';
import { SqlLlmUsageRepository } from '../src/infrastructure/storage/sql/repositories/llm-usage-repository.js';

const AT = new Date('2026-12-17T09:30:00.000Z');

function usage(overrides = {}) {
  return {
    id: 'usage-1',
    documentId: '4063482',
    model: 'claude-haiku-5-5',
    tokensIn: 100,
    tokensOut: 50,
    credits: 0,
    outcome: 'ok',
    at: AT,
    ...overrides,
  };
}

/** Mirrors Forge: DML answers from `execute`, SELECTs with a rows array. */
function fakeClient(responder = () => ({ rows: [] })) {
  const calls = [];
  return {
    calls,
    prepare(query) {
      const statement = {
        params: [],
        bindParams(...params) {
          statement.params = params;
          calls.push({ query, params });
          return statement;
        },
        execute: () => responder(query, statement.params),
      };
      return statement;
    },
  };
}

test('record inserts one ledger row in the llm_usage column order', async () => {
  const client = fakeClient();
  const repository = new SqlLlmUsageRepository({ client });

  assert.equal(await repository.record(usage()), 'written');

  const [call] = client.calls;
  assert.match(call.query, /^INSERT INTO llm_usage/);
  assert.deepEqual(call.params, [
    'usage-1',
    '2026-12-17 09:00:00',
    'claude-haiku-5-5',
    '4063482',
    100,
    50,
    0,
    'ok',
    '2026-12-17 09:30:00',
  ]);
});

test('a retried recording of the same call converges instead of double-counting', async () => {
  const duplicate = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
  const client = fakeClient(() => {
    throw duplicate;
  });
  const repository = new SqlLlmUsageRepository({ client });

  assert.equal(await repository.record(usage()), 'already-recorded');
});

test('the per-space sum is bounded to the UTC day and returned as a number', async () => {
  const client = fakeClient(() => ({ rows: [{ total_tokens: '1250' }] }));
  const repository = new SqlLlmUsageRepository({ client });

  const total = await repository.sumTokensForSpaceOnDay('solenym', { dayStart: AT });

  assert.equal(total, 1250);
  assert.equal(typeof total, 'number', 'Forge returns SUM as a string; the mapper converts it');
  assert.deepEqual(client.calls[0].params, ['solenym', '2026-12-17 00:00:00', '2026-12-18 00:00:00']);
});

test('tokensBySpaceForDay groups the day ledger by space and converts string totals', async () => {
  const client = fakeClient(() => ({
    rows: [
      { space_key: 'solenym', total_tokens: '1250' },
      { space_key: 'archive', total_tokens: '300' },
    ],
  }));
  const repository = new SqlLlmUsageRepository({ client });

  const totals = await repository.tokensBySpaceForDay({ dayStart: AT });

  assert.deepEqual(totals, { solenym: 1250, archive: 300 });
  assert.deepEqual(client.calls[0].params, ['2026-12-17 00:00:00', '2026-12-18 00:00:00']);
  assert.match(client.calls[0].query, /GROUP BY documents\.space_key/);
});

test('usage ids are deterministic per job, and per request instant on the manual path', () => {
  const byJob = llmUsageId({ documentId: '4063482', versionNumber: 4, jobId: 'job-1', requestedAt: AT });
  assert.equal(byJob, llmUsageId({ documentId: '4063482', versionNumber: 4, jobId: 'job-1', requestedAt: new Date() }));
  assert.notEqual(byJob, llmUsageId({ documentId: '4063482', versionNumber: 4, jobId: 'job-2', requestedAt: AT }));

  const manual = llmUsageId({ documentId: '4063482', versionNumber: 4, requestedAt: AT });
  assert.equal(manual, llmUsageId({ documentId: '4063482', versionNumber: 4, requestedAt: new Date(AT) }));
  assert.notEqual(manual, llmUsageId({ documentId: '4063482', versionNumber: 4, requestedAt: new Date('2026-12-17T09:31:00.000Z') }));
});

test('the in-memory ledger rejects a null space like the SQL one', async () => {
  const repository = new InMemoryLlmUsageRepository();
  await assert.rejects(() => repository.sumTokensForSpaceOnDay(null, { dayStart: AT }), /needs a spaceKey/);
});

test('the in-memory ledger dedupes by id and sums only the space and day asked for', async () => {
  const documents = new InMemoryDocumentRepository();
  await documents.upsert({ documentId: '4063482', spaceKey: 'solenym' });
  const repository = new InMemoryLlmUsageRepository({ documentRepository: documents });

  assert.equal(await repository.record(usage()), 'written');
  assert.equal(await repository.record(usage({ tokensIn: 999 })), 'already-recorded');
  await repository.record(usage({ id: 'usage-yesterday', tokensIn: 500, at: new Date('2026-12-16T09:30:00.000Z') }));
  await repository.record(
    usage({ id: 'usage-other-space', documentId: '999', spaceKey: 'archive', tokensIn: 700, tokensOut: 0 }),
  );

  assert.equal(await repository.sumTokensForSpaceOnDay('solenym', { dayStart: AT }), 150);
  assert.equal(await repository.sumTokensForSpaceOnDay('archive', { dayStart: AT }), 700);
  assert.equal(await repository.sumTokensForSpaceOnDay('solenym', { dayStart: new Date('2026-12-18T00:00:00.000Z') }), 0);
  assert.deepEqual(await repository.tokensBySpaceForDay({ dayStart: AT }), { solenym: 150, archive: 700 });
});
