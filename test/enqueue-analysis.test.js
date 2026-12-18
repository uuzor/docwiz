import assert from 'node:assert/strict';
import { test } from 'node:test';

import { enqueueAnalysis } from '../src/core/use-cases/enqueue-analysis.js';
import {
  InMemoryConfigRepository,
  InMemoryDocumentRepository,
  InMemoryJobRepository,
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
        space: { id: 32901, key: spaceKey },
        version: { number: version },
      },
    },
  };
}

function harness({ config = {}, documents = [] } = {}) {
  const pushed = [];
  const queue = { push: async (message) => pushed.push(message) };
  const documentRepository = new InMemoryDocumentRepository();
  const jobRepository = new InMemoryJobRepository();
  const configRepository = new InMemoryConfigRepository(config);

  for (const document of documents) documentRepository.upsert(document);

  return {
    pushed,
    jobRepository,
    run: (event) => enqueueAnalysis(event, { queue, documentRepository, jobRepository, configRepository }),
  };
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
