import assert from 'node:assert/strict';
import { test } from 'node:test';

import { annotationEventId, annotationId } from '../src/core/ids.js';
import { MAX_QUOTE_EXCERPT } from '../src/core/taxonomy.js';
import {
  SqlAnnotationRepository,
  toAnnotation,
  toRow,
} from '../src/infrastructure/storage/sql/repositories/annotation-repository.js';

const duplicate = () =>
  Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });

/** Mirrors Forge: SELECT answers with an array, DML with an UpdateQueryResponse object. */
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
        execute: () => responder(query, statement.params, calls.length - 1),
      };
      return statement;
    },
  };
}

const baseAnnotation = {
  id: annotationId({
    documentId: '8200001',
    versionNumber: 7,
    category: 'risk',
    quoteHash: 'a'.repeat(64),
    spanStart: 412,
  }),
  documentId: '8200001',
  versionNumber: 7,
  category: 'risk',
  priority: 'critical',
  status: 'inferred',
  confidence: 0.92,
  anchorType: 'page-xhtml',
  blockId: 'block-3',
  spanStart: 412,
  spanEnd: 458,
  quoteHash: 'a'.repeat(64),
  quoteExcerpt: 'liability cap of $84,000 applies to all claims',
  authorAccountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2',
  authorSource: 'version_history',
  createdAt: new Date('2026-11-04T09:12:00.000Z'),
  supersededBy: null,
};

test('upsertAnalysis inserts the annotation with a derived severity rank', async () => {
  const client = fakeClient();
  const repository = new SqlAnnotationRepository({ client });

  assert.equal(await repository.upsertAnalysis(baseAnnotation), 'inserted');

  const [call] = client.calls;
  assert.match(call.query, /^INSERT INTO annotations/);
  assert.equal(call.params[0], baseAnnotation.id);
  assert.equal(call.params[5], 1, 'critical must rank first, not sort alphabetically');
});

test('re-analysing the same annotation refreshes analysis fields but never touches a verdict', async () => {
  const client = fakeClient((query) => {
    if (query.startsWith('INSERT')) throw duplicate();
    return { rows: { affectedRows: 1 } };
  });
  const repository = new SqlAnnotationRepository({ client });

  assert.equal(await repository.upsertAnalysis({ ...baseAnnotation, confidence: 0.75 }), 'updated');

  const update = client.calls[1];
  assert.match(update.query, /^UPDATE annotations SET/);
  for (const humanField of ['status', 'superseded_by', 'created_at']) {
    assert.doesNotMatch(update.query, new RegExp(`\\b${humanField}\\s*=`), `${humanField} is human-owned`);
  }
  assert.match(update.query, /WHERE id = \?$/);
});

test('invalid vocabulary is rejected before it reaches the database', async () => {
  const client = fakeClient();
  const repository = new SqlAnnotationRepository({ client });

  await assert.rejects(
    () => repository.upsertAnalysis({ ...baseAnnotation, priority: 'urgent' }),
    /Unknown priority/,
  );
  await assert.rejects(
    () => repository.upsertAnalysis({ ...baseAnnotation, anchorType: 'html' }),
    /Unknown anchorType/,
  );
  assert.equal(client.calls.length, 0);
});

test('a verdict is recorded as an event before the status projection', async () => {
  const client = fakeClient((query) => {
    if (query.startsWith('SELECT')) return { rows: [{ id: baseAnnotation.id }] };
    return { rows: { affectedRows: 1 } };
  });
  const repository = new SqlAnnotationRepository({ client });

  const at = new Date('2026-12-17T10:00:00.000Z');
  const outcome = await repository.recordVerdict(baseAnnotation.id, {
    status: 'verified',
    actorAccountId: '712020:25dd1a4c',
    at,
    note: 'checked with legal',
  });

  assert.equal(outcome, 'changed');
  assert.match(client.calls[0].query, /^SELECT/, 'existence is checked before an audit row is written');
  assert.match(client.calls[1].query, /^INSERT INTO annotation_events/);
  assert.match(client.calls[2].query, /^UPDATE annotations SET status/);
  assert.equal(client.calls[1].params[2], 'verified');
  assert.equal(client.calls[1].params[3], '712020:25dd1a4c');
  assert.deepEqual(JSON.parse(client.calls[1].params[5]), { note: 'checked with legal' });
});

test('a verdict needs an actor, because attribution is the product', async () => {
  const repository = new SqlAnnotationRepository({ client: fakeClient() });

  await assert.rejects(
    () => repository.recordVerdict(baseAnnotation.id, { status: 'verified' }),
    /actorAccountId/,
  );
  await assert.rejects(
    () => repository.recordVerdict(baseAnnotation.id, { status: 'inferred', actorAccountId: 'x' }),
    /Unknown verdict status/,
  );
});

test('replaying the same verdict at the same instant does not duplicate the audit trail', async () => {
  const at = new Date('2026-12-17T10:00:00.000Z');
  const first = annotationEventId({ annotationId: baseAnnotation.id, eventType: 'verified', actorAccountId: 'u1', at });
  const replay = annotationEventId({ annotationId: baseAnnotation.id, eventType: 'verified', actorAccountId: 'u1', at });
  assert.equal(first, replay, 'the same action must produce the same event id');

  const client = fakeClient((query) => {
    if (query.startsWith('SELECT')) return { rows: [{ id: baseAnnotation.id }] };
    if (query.startsWith('INSERT')) throw duplicate();
    return { rows: { affectedRows: 0 } };
  });
  const repository = new SqlAnnotationRepository({ client });

  assert.equal(
    await repository.recordVerdict(baseAnnotation.id, { status: 'verified', actorAccountId: 'u1', at }),
    'unchanged',
  );
});

test('supersede links the old annotation to its replacement and keeps the row', async () => {
  const client = fakeClient(() => ({ rows: { affectedRows: 1 } }));
  const repository = new SqlAnnotationRepository({ client });

  assert.equal(
    await repository.supersede('old-id', 'new-id', {
      at: new Date('2026-12-17T11:00:00.000Z'),
      reason: 'document version 8',
    }),
    true,
  );

  const [update, event] = client.calls;
  assert.match(update.query, /^UPDATE annotations SET status = \?, superseded_by = \?/);
  assert.deepEqual(update.params, ['superseded', 'new-id', 'old-id']);

  assert.match(event.query, /^INSERT INTO annotation_events/);
  assert.equal(event.params[1], 'old-id');
  assert.equal(event.params[2], 'superseded');
  assert.equal(event.params[4], 'system');
  assert.deepEqual(JSON.parse(event.params[5]), { supersededBy: 'new-id', reason: 'document version 8' });
});

test('listByDocument orders by severity and clamps the limit', async () => {
  const client = fakeClient(() => ({ rows: [] }));
  const repository = new SqlAnnotationRepository({ client });

  // Forge rejects a placeholder in LIMIT, so the bound is part of the statement.
  await repository.listByDocument('8200001', { limit: 9_999 });
  assert.match(client.calls[0].query, /ORDER BY priority_rank, created_at LIMIT 500$/);
  assert.deepEqual(client.calls[0].params, ['8200001']);

  await repository.listByDocument('8200001', { status: 'needs_verification', limit: 0 });
  assert.match(client.calls[1].query, /status = \?/);
  assert.match(client.calls[1].query, /LIMIT 200$/);
  assert.deepEqual(client.calls[1].params, ['8200001', 'needs_verification']);
});

test('countByPriority converts strings and returns severity order', async () => {
  const repository = new SqlAnnotationRepository({
    client: fakeClient(() => ({
      rows: [
        { priority: 'low', total: '2' },
        { priority: 'critical', total: '1' },
        { priority: 'high', total: '4' },
      ],
    })),
  });

  assert.deepEqual(await repository.countByPriority('8200001'), { critical: 1, high: 4, low: 2 });
});

test('row mapping restores numbers, dates and nulls', () => {
  const annotation = toAnnotation({
    id: baseAnnotation.id,
    document_id: '8200001',
    version_number: '7',
    category: 'risk',
    priority: 'critical',
    priority_rank: '1',
    status: 'verified',
    confidence: '0.920',
    anchor_type: 'page-xhtml',
    block_id: null,
    span_start: '412',
    span_end: null,
    quote_hash: 'a'.repeat(64),
    quote_excerpt: 'liability cap',
    author_account_id: null,
    author_source: 'version_history',
    created_at: '2026-11-04 09:12:00',
    superseded_by: null,
  });

  assert.equal(annotation.confidence, 0.92);
  assert.equal(annotation.priorityRank, 1);
  assert.equal(annotation.versionNumber, 7);
  assert.equal(annotation.spanEnd, null);
  assert.equal(annotation.blockId, null);
  assert.equal(annotation.createdAt.toISOString(), '2026-11-04T09:12:00.000Z');
});

test('quote excerpts are truncated to the column width instead of failing the write', () => {
  const row = toRow({ ...baseAnnotation, quoteExcerpt: 'x'.repeat(900) });
  assert.equal(row.quote_excerpt.length, MAX_QUOTE_EXCERPT);
});

test('a verdict for an unknown annotation fails loudly instead of orphaning an event', async () => {
  const client = fakeClient(() => ({ rows: [] }));
  const repository = new SqlAnnotationRepository({ client });

  await assert.rejects(
    () =>
      repository.recordVerdict('missing-id', {
        status: 'verified',
        actorAccountId: 'u1',
        at: new Date('2026-12-17T10:00:00.000Z'),
      }),
    /unknown annotation/,
  );
  assert.equal(client.calls.length, 1, 'only the existence check ran');
});

test('supersede reports false and writes no event when the old annotation is gone', async () => {
  const client = fakeClient(() => ({ rows: { affectedRows: 0 } }));
  const repository = new SqlAnnotationRepository({ client });

  assert.equal(await repository.supersede('missing', 'next', { at: new Date() }), false);
  assert.equal(client.calls.length, 1, 'no orphan superseded event');
});

test('a verdict without an explicit instant is rejected, not silently stamped', async () => {
  const repository = new SqlAnnotationRepository({ client: fakeClient() });

  await assert.rejects(
    () => repository.recordVerdict(baseAnnotation.id, { status: 'verified', actorAccountId: 'u1' }),
    /explicit Date/,
  );
  await assert.rejects(
    () => repository.supersede('old-id', 'new-id'),
    /explicit Date/,
  );
});
