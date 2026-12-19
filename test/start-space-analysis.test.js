import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ESTIMATED_OUTPUT_TOKENS,
  MAX_ANALYSIS_PAGES_PER_RUN,
  estimateAnalysisTokens,
  startSpaceAnalysis,
} from '../src/core/use-cases/start-space-analysis.js';
import {
  InMemoryConfigRepository,
  InMemoryDocumentRepository,
  InMemoryJobRepository,
  InMemoryLlmUsageRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T10:00:00.000Z');

function doc(overrides = {}) {
  return {
    documentId: 'doc1',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '1',
    title: 'Launch plan',
    currentVersion: 2,
    analyzedVersion: null,
    tokenEstimate: 1000,
    indexState: 'indexed',
    updatedAt: NOW,
    ...overrides,
  };
}

function queue() {
  const pushed = [];
  return { pushed, push: async (message) => pushed.push(message) };
}

async function harness({ documents = [], config = { 'index.spaces': JSON.stringify(['solenym']) } } = {}) {
  const documentRepository = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository(config);
  const llmUsageRepository = new InMemoryLlmUsageRepository({ documentRepository });
  for (const entry of documents) await documentRepository.upsert(entry);
  return {
    documentRepository,
    jobRepository,
    configRepository,
    llmUsageRepository,
    queue: queue(),
  };
}

test('analysis sweep queues unanalyzed and stale pages, skipping current and queued ones', async () => {
  const h = await harness({
    documents: [
      doc({ documentId: 'fresh', analyzedVersion: null }),
      doc({ documentId: 'stale', currentVersion: 4, analyzedVersion: 2 }),
      doc({ documentId: 'current', currentVersion: 2, analyzedVersion: 2 }),
    ],
  });
  // A previous click already queued this version; the deterministic job claim dedupes it.
  await h.jobRepository.claim({
    jobId: (await import('../src/core/ids.js')).analysisJobId({ documentId: 'fresh', versionNumber: 2 }),
    kind: 'analysis',
    documentId: 'fresh',
    at: NOW,
  });

  const result = await startSpaceAnalysis({
    spaceKey: 'solenym',
    ...h,
    queue: h.queue,
    now: NOW,
    requestedBy: 'acc-admin',
  });

  assert.equal(result.queued, true);
  assert.equal(result.count, 1);
  assert.equal(result.skippedQueued, 1);
  assert.equal(result.skippedBudget, 0);
  assert.deepEqual(h.queue.pushed.map((message) => message.body.documentId), ['stale']);
  assert.equal(h.queue.pushed[0].body.requestedBy, 'acc-admin');
  assert.equal(h.queue.pushed[0].body.requestedAt, NOW.toISOString());
  assert.ok(h.queue.pushed[0].body.jobId);
});

test('an up-to-date space queues nothing and says so', async () => {
  const h = await harness({ documents: [doc({ analyzedVersion: 2 })] });

  const result = await startSpaceAnalysis({ spaceKey: 'solenym', ...h, queue: h.queue, now: NOW });

  assert.equal(result.queued, false);
  assert.equal(result.reason, 'nothing_to_analyze');
  assert.equal(h.queue.pushed.length, 0);
});

test('the daily token budget limits how many pages are queued', async () => {
  const h = await harness({
    documents: [
      doc({ documentId: 'a', tokenEstimate: 1000 }),
      doc({ documentId: 'b', tokenEstimate: 1000 }),
      doc({ documentId: 'c', tokenEstimate: 1000 }),
    ],
    config: {
      'index.spaces': JSON.stringify(['solenym']),
      'analysis.daily_token_budget': '7000',
    },
  });
  // Per page estimate is 1000 input + 1500 output = 2500; 7000 fits two of three.
  await h.llmUsageRepository.record({
    id: 'u1',
    documentId: 'a',
    spaceKey: 'solenym',
    tokensIn: 2000,
    tokensOut: 0,
    at: NOW,
  });

  const result = await startSpaceAnalysis({ spaceKey: 'solenym', ...h, queue: h.queue, now: NOW });

  assert.equal(result.queued, true);
  assert.equal(result.count, 2, '5000 remaining fits two 2500-token pages');
  assert.equal(result.skippedBudget, 1);
  assert.equal(result.estimatedTokens, 5000);
  assert.equal(result.remainingTokens, 0);
});

test('a zero token budget queues nothing and says budget_exceeded', async () => {
  const h = await harness({
    documents: [doc()],
    config: { 'index.spaces': JSON.stringify(['solenym']), 'analysis.daily_token_budget': '0' },
  });

  const result = await startSpaceAnalysis({ spaceKey: 'solenym', ...h, queue: h.queue, now: NOW });

  assert.equal(result.queued, false);
  assert.equal(result.reason, 'budget_exceeded');
  assert.equal(result.skippedBudget, 1);
  assert.equal(h.queue.pushed.length, 0);
});

test('excluded and unselected spaces are refused before touching pages', async () => {
  const excluded = await harness({
    documents: [doc()],
    config: { 'index.spaces': JSON.stringify(['solenym']), excluded_spaces: JSON.stringify(['solenym']) },
  });
  assert.equal((await startSpaceAnalysis({ spaceKey: 'solenym', ...excluded, queue: excluded.queue, now: NOW })).reason, 'space_excluded');

  const unselected = await harness({ documents: [doc()], config: {} });
  assert.equal((await startSpaceAnalysis({ spaceKey: 'solenym', ...unselected, queue: unselected.queue, now: NOW })).reason, 'not_selected');
  assert.equal(excluded.queue.pushed.length, 0);
  assert.equal(unselected.queue.pushed.length, 0);
});

test('the sweep is capped and the token estimate is conservative', () => {
  assert.equal(estimateAnalysisTokens({ tokenEstimate: 100 }), 100 + ESTIMATED_OUTPUT_TOKENS);
  assert.equal(estimateAnalysisTokens({}), 2000 + ESTIMATED_OUTPUT_TOKENS);
  assert.ok(MAX_ANALYSIS_PAGES_PER_RUN > 0);
});
