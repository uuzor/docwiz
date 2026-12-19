import assert from 'node:assert/strict';
import { test } from 'node:test';

import { enqueueAnalysis } from '../src/core/use-cases/enqueue-analysis.js';
import {
  InMemoryConfigRepository,
  InMemoryDocumentRepository,
  InMemoryJobRepository,
  InMemoryLlmUsageRepository,
} from '../src/infrastructure/memory/repositories.js';

const AT = '2026-12-17T09:30:00.000Z';

function pageEvent({ id = '4063482', version = 4, spaceKey = 'solenym', status = 'current', type = 'avi:confluence:updated:page' } = {}) {
  return {
    body: {
      eventType: type,
      atlassianId: '712020:25dd1a4c',
      eventCreatedDate: AT,
      selfGenerated: false,
      content: {
        id,
        type: 'page',
        status,
        title: 'solenym',
        space: spaceKey ? { id: 32901, key: spaceKey } : { id: 32901 },
        version: { number: version },
      },
    },
  };
}

function harness({ config = {}, documents = [], llmUsageRepository = null } = {}) {
  const pushed = [];
  const queue = { push: async (message) => pushed.push(message) };
  const documentRepository = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository(config);

  for (const document of documents) documentRepository.upsert(document);

  return {
    pushed,
    jobRepository,
    run: (event) =>
      enqueueAnalysis(event, { queue, documentRepository, jobRepository, configRepository, llmUsageRepository }),
  };
}

async function seededUsage(tokensIn, at = new Date(AT)) {
  const llmUsageRepository = new InMemoryLlmUsageRepository();
  await llmUsageRepository.record({
    id: `seed-${at.toISOString()}-${tokensIn}`,
    documentId: '4063482',
    spaceKey: 'solenym',
    model: 'claude-haiku-5-5',
    tokensIn,
    tokensOut: 0,
    outcome: 'ok',
    at,
  });
  return llmUsageRepository;
}

test('an edit queues exactly one analysis, stamped with the event instant', async () => {
  const { pushed, run } = harness();

  const result = await run(pageEvent());

  assert.equal(result.queued, true);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].body.documentId, '4063482');
  assert.equal(pushed[0].body.requestedAt, AT, 'the instant comes from the event, not the clock');
  assert.equal(pushed[0].body.requestedBy, '712020:25dd1a4c');
  assert.ok(pushed[0].body.jobId, 'the consumer needs the job id to close the job');
});

test('the same event delivered twice queues once', async () => {
  const { pushed, run } = harness();

  const first = await run(pageEvent());
  const second = await run(pageEvent());

  assert.equal(first.queued, true);
  assert.equal(second.queued, false);
  assert.equal(second.reason, 'duplicate');
  assert.equal(pushed.length, 1, 'a duplicate must not pay for a second model call');
});

test('a later version of the same page queues again', async () => {
  const { pushed, run } = harness();

  await run(pageEvent({ version: 4 }));
  const next = await run(pageEvent({ version: 5 }));

  assert.equal(next.queued, true);
  assert.equal(pushed.length, 2);
});

test('an excluded space is skipped before any work is done', async () => {
  const { pushed, run } = harness({ config: { excluded_spaces: JSON.stringify(['solenym']) } });

  const result = await run(pageEvent());

  assert.equal(result.queued, false);
  assert.equal(result.reason, 'space_excluded');
  assert.equal(pushed.length, 0);
});

test('the exclude list is case-insensitive, because space keys are quoted loosely by hand', async () => {
  const { run } = harness({ config: { excluded_spaces: JSON.stringify(['Solenym']) } });
  assert.equal((await run(pageEvent())).reason, 'space_excluded');
});

test('a version already analyzed is closed as skipped instead of queued', async () => {
  const { pushed, run } = harness({
    documents: [
      {
        documentId: '4063482',
        sourceKind: 'page',
        spaceKey: 'solenym',
        spaceId: '32901',
        title: 'solenym',
        currentVersion: 4,
        analyzedVersion: 4,
        indexState: 'analyzed',
        updatedAt: new Date(AT),
      },
    ],
  });

  const result = await run(pageEvent({ version: 4 }));

  assert.equal(result.queued, false);
  assert.equal(result.reason, 'already_analyzed');
  assert.equal(pushed.length, 0);

  const job = await run(pageEvent({ version: 4 })).then(() => null);
  assert.equal(job, null);
});

test('a queue failure closes the job as failed so the next delivery can retry', async () => {
  const documentRepository = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository();
  let fail = true;
  const queue = {
    push: async () => {
      if (fail) throw new Error('queue unavailable');
    },
  };

  await assert.rejects(
    () => enqueueAnalysis(pageEvent(), { queue, documentRepository, jobRepository, configRepository }),
    /queue unavailable/,
  );

  const [job] = [...jobRepository.rows.values()];
  assert.equal(job.state, 'failed');
  assert.equal(job.errorCode, 'ENQUEUE_FAILED');

  fail = false;
  const retried = await enqueueAnalysis(pageEvent(), { queue, documentRepository, jobRepository, configRepository });
  assert.equal(retried.queued, true, 'a failed job is reclaimable');
});

test('a draft is refused without creating a job row', async () => {
  const { run, jobRepository } = harness();

  const result = await run(pageEvent({ status: 'draft' }));

  assert.equal(result.queued, false);
  assert.equal(result.reason, 'not_current');
  assert.equal(jobRepository.rows.size, 0);
});

test('a space at its daily token budget queues an index-only job instead of a model call', async () => {
  const { pushed, run, jobRepository } = harness({
    config: { 'analysis.daily_token_budget': '1000' },
    llmUsageRepository: await seededUsage(1000),
  });

  const result = await run(pageEvent());

  assert.equal(result.queued, true, 'indexing is free, so the page is still seen');
  assert.equal(result.indexOnly, true);
  assert.equal(result.reason, 'budget_exceeded');
  assert.equal(result.usedTokens, 1000);
  assert.equal(result.budgetTokens, 1000);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].body.indexOnly, true);
  const [job] = [...jobRepository.rows.values()];
  assert.equal(job.kind, 'index', 'the job is recorded as index work, not analysis');
});

test('an over-budget index-only job does not burn the version’s analysis claim', async () => {
  const documents = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository({ 'analysis.daily_token_budget': '0' });
  const llmUsageRepository = await seededUsage(0);
  const pushed = [];
  const queue = { push: async (message) => pushed.push(message) };
  const deps = { queue, documentRepository: documents, jobRepository, configRepository, llmUsageRepository };

  const first = await enqueueAnalysis(pageEvent(), deps);
  assert.equal(first.indexOnly, true);

  await configRepository.set('analysis.daily_token_budget', '1000000');
  const second = await enqueueAnalysis(pageEvent(), deps);

  assert.equal(second.queued, true);
  assert.equal(second.indexOnly, undefined, 'a budget-permitting event runs real analysis');
  assert.notEqual(second.jobId, first.jobId, 'index-only and analysis jobs live in separate id namespaces');
  assert.equal(pushed.length, 2);
});

test('an over-budget event for an already analyzed version still refreshes the corpus', async () => {
  const { run, pushed } = harness({
    config: { 'analysis.daily_token_budget': '1000' },
    llmUsageRepository: await seededUsage(1000),
    documents: [
      {
        documentId: '4063482',
        sourceKind: 'page',
        spaceKey: 'solenym',
        spaceId: '32901',
        title: 'solenym',
        currentVersion: 4,
        analyzedVersion: 4,
        indexState: 'indexed',
        indexedAt: new Date(AT),
        updatedAt: new Date(AT),
      },
    ],
  });

  const result = await run(pageEvent({ version: 4 }));

  assert.equal(result.queued, true);
  assert.equal(result.indexOnly, true);
  assert.equal(pushed[0].body.indexOnly, true, 'already-analyzed only skips the model path, not the free one');
});

test('without a configured budget the gate does not engage, however much was spent', async () => {
  const { run } = harness({ llmUsageRepository: await seededUsage(999_999) });

  const result = await run(pageEvent());
  assert.equal(result.queued, true);
  assert.equal(result.indexOnly, undefined);
});

test('a per-space budget of zero stops automatic analysis for that space only', async () => {
  const { run, pushed } = harness({
    config: {
      'analysis.daily_token_budget': '500000',
      'analysis.daily_token_budget:solenym': '0',
    },
    llmUsageRepository: await seededUsage(0),
  });

  const result = await run(pageEvent());
  assert.equal(result.reason, 'budget_exceeded');
  assert.equal(result.budgetTokens, 0);
  assert.equal(result.indexOnly, true);
  assert.equal(pushed[0].body.indexOnly, true);
});

test('a spaceless event fails open instead of throwing against the ledger', async () => {
  // parsePageEvent tolerates a payload with no space key; the gate must not turn
  // that tolerance into a throwing sum query (the SQL ledger rejects a null space).
  const { run } = harness({
    config: { 'analysis.daily_token_budget': '1000' },
    llmUsageRepository: await seededUsage(1000),
  });

  const result = await run(pageEvent({ spaceKey: null }));
  assert.equal(result.queued, true);
});

test('yesterday\u2019s spend does not count against today\u2019s budget', async () => {
  const { run } = harness({
    config: { 'analysis.daily_token_budget': '1000' },
    llmUsageRepository: await seededUsage(1000, new Date('2026-12-16T09:30:00.000Z')),
  });

  assert.equal((await run(pageEvent())).queued, true);
});

test('an edit past the indexed version marks the page stale, so the crawl picks it up', async () => {
  const documents = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository();
  const queue = { push: async () => {} };
  await documents.upsert({
    documentId: '4063482',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'solenym',
    currentVersion: 4,
    analyzedVersion: 4,
    indexState: 'indexed',
    indexedAt: new Date(AT),
    updatedAt: new Date(AT),
  });

  await enqueueAnalysis(pageEvent({ version: 5 }), { queue, documentRepository: documents, jobRepository, configRepository });

  const document = await documents.findById('4063482');
  assert.equal(document.indexState, 'stale', 'the blocks describe text that has changed');
  assert.equal(document.currentVersion, 5);
});

test('an edit to a page that was never indexed does not invent an index state', async () => {
  const documents = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository();
  const queue = { push: async () => {} };
  await documents.upsert({
    documentId: '4063482',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'solenym',
    currentVersion: 4,
    analyzedVersion: null,
    indexState: 'pending',
    updatedAt: new Date(AT),
  });

  await enqueueAnalysis(pageEvent({ version: 5 }), { queue, documentRepository: documents, jobRepository, configRepository });

  assert.equal((await documents.findById('4063482')).indexState, 'pending');
});
