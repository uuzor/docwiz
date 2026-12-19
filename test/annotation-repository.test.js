import assert from 'node:assert/strict';
import { test } from 'node:test';

import { annotationEventId, annotationId, annotationLinkedEventId } from '../src/core/ids.js';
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
  assert.match(update.query, /^UPDATE annotations SET status = \?, superseded_by = \?, change_kind = \?/);
  // No drift classification was passed, so the old row keeps a null kind rather than a guess.
  assert.deepEqual(update.params, ['superseded', 'new-id', null, null, 'old-id']);

  assert.match(event.query, /^INSERT INTO annotation_events/);
  assert.equal(event.params[1], 'old-id');
  assert.equal(event.params[2], 'superseded');
  assert.equal(event.params[4], 'system');
  assert.deepEqual(JSON.parse(event.params[5]), {
    supersededBy: 'new-id',
    reason: 'document version 8',
    changeKind: null,
    changedAtVersion: null,
  });
});

test('a retirement records why the finding went, so the audit trail is not a guess', async () => {
  const client = fakeClient(() => ({ rows: { affectedRows: 1 } }));
  const repository = new SqlAnnotationRepository({ client });

  await repository.retire('old-id', {
    at: new Date('2026-12-17T11:00:00.000Z'),
    reason: 'unflagged_but_present',
    changeKind: 'unflagged',
    changedAtVersion: 9,
  });

  const [, event] = client.calls;
  assert.deepEqual(JSON.parse(event.params[5]), {
    supersededBy: null,
    reason: 'unflagged_but_present',
    changeKind: 'unflagged',
    changedAtVersion: 9,
  });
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

test('searchBySpace joins documents, binds the filters and inlines the clamped limit', async () => {
  const client = fakeClient(() => ({
    rows: [
      {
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
        span_end: '458',
        quote_hash: baseAnnotation.quoteHash,
        quote_excerpt: 'liability cap',
        author_account_id: null,
        author_source: 'version_history',
        created_at: '2026-11-04 09:12:00',
        superseded_by: null,
        document_title: 'Vendor agreement',
        space_key: 'solenym',
      },
    ],
  }));
  const repository = new SqlAnnotationRepository({ client });

  const results = await repository.searchBySpace('solenym', { category: 'risk', priority: 'critical', limit: 9999 });

  assert.equal(results.length, 1);
  assert.equal(results[0].documentTitle, 'Vendor agreement');
  assert.equal(results[0].spaceKey, 'solenym');
  assert.equal(results[0].priorityRank, 1);

  const [{ query, params }] = client.calls;
  assert.match(query, /FROM annotations JOIN documents ON documents\.document_id = annotations\.document_id/);
  assert.match(query, /documents\.space_key = \?/);
  assert.match(query, /documents\.index_state <> 'trashed'/);
  assert.match(query, /annotations\.version_number = documents\.analyzed_version/);
  assert.match(query, /annotations\.status <> 'superseded'/);
  assert.match(query, /annotations\.category = \?/);
  assert.match(query, /annotations\.priority = \?/);
  assert.match(query, /ORDER BY annotations\.priority_rank, annotations\.created_at/);
  assert.ok(query.endsWith('LIMIT 50'), 'the limit is inlined and clamped to the hard cap');
  assert.ok(!query.includes('LIMIT ?'), 'Forge rejects a placeholder in LIMIT');
  assert.deepEqual(params, ['solenym', 'risk', 'critical']);
});

test('recording a link writes the row and then its linked audit event', async () => {
  const client = fakeClient(() => ({ rows: { affectedRows: 1 } }));
  const repository = new SqlAnnotationRepository({ client });
  repository.findById = async () => ({ id: baseAnnotation.id });
  const at = new Date('2026-12-18T10:00:00.000Z');

  const outcome = await repository.recordLink({
    id: 'link-1',
    annotationId: baseAnnotation.id,
    relation: 'tracked_by',
    targetType: 'jira_issue',
    targetId: 'ENG-42',
    actorAccountId: 'acc-1',
    at,
    payload: { issueKey: 'ENG-42', url: 'https://site.atlassian.net/browse/ENG-42' },
  });

  assert.equal(outcome, 'inserted');
  assert.match(client.calls[0].query, /^INSERT INTO annotation_links/);
  assert.deepEqual(client.calls[0].params.slice(0, 5), [
    'link-1',
    baseAnnotation.id,
    'tracked_by',
    'jira_issue',
    'ENG-42',
  ]);
  assert.match(client.calls[1].query, /^INSERT INTO annotation_events/);
  assert.equal(client.calls[1].params[0], annotationLinkedEventId({ annotationId: baseAnnotation.id, linkId: 'link-1' }));
  assert.equal(client.calls[1].params[2], 'linked');
  assert.equal(client.calls[1].params[3], 'acc-1');
  assert.equal(client.calls[1].params[4], 'user');
  assert.deepEqual(JSON.parse(client.calls[1].params[5]), {
    issueKey: 'ENG-42',
    url: 'https://site.atlassian.net/browse/ENG-42',
  });
});

test('replaying a link is idempotent and keeps one audit event', async () => {
  const client = fakeClient((query) => {
    if (query.startsWith('INSERT INTO annotation_links')) throw duplicate();
    return { rows: { affectedRows: 0 } };
  });
  const repository = new SqlAnnotationRepository({ client });
  repository.findById = async () => ({ id: baseAnnotation.id });

  const outcome = await repository.recordLink({
    id: 'link-1',
    annotationId: baseAnnotation.id,
    relation: 'tracked_by',
    targetType: 'jira_issue',
    targetId: 'ENG-42',
    actorAccountId: 'acc-1',
    at: new Date('2026-12-18T10:00:00.000Z'),
  });

  assert.equal(outcome, 'existing');
  assert.equal(client.calls.length, 2, 'link insert replay still attempts the deduped event insert');
});

test('a link for an unknown annotation fails before writing anything', async () => {
  const client = fakeClient(() => ({ rows: [] }));
  const repository = new SqlAnnotationRepository({ client });

  await assert.rejects(
    () =>
      repository.recordLink({
        id: 'link-1',
        annotationId: 'missing',
        relation: 'tracked_by',
        targetType: 'jira_issue',
        targetId: 'ENG-42',
        actorAccountId: 'acc-1',
        at: new Date('2026-12-18T10:00:00.000Z'),
      }),
    /unknown annotation/,
  );
  assert.equal(client.calls.length, 1);
});

test('countBySpace restricts the aggregate to the readable document ids', async () => {
  const client = fakeClient(() => ({
    rows: [{ priority: 'critical', category: 'risk', status: 'needs_verification', total: '1' }],
  }));
  const repository = new SqlAnnotationRepository({ client });

  const counts = await repository.countBySpace('solenym', { documentIds: ['doc1', 'doc2'] });

  assert.equal(counts.total, 1);
  assert.match(client.calls[0].query, /annotations\.document_id IN \(\?, \?\)/);
  assert.deepEqual(client.calls[0].params, ['solenym', 'doc1', 'doc2']);

  const empty = await repository.countBySpace('solenym', { documentIds: [] });
  assert.equal(empty.total, 0);
  assert.equal(client.calls.length, 1, 'an empty readable set skips the query instead of falling back');
});

test('link lists map rows and the batch query is bounded', async () => {
  const client = fakeClient(() => ({
    rows: [
      {
        id: 'link-1',
        annotation_id: baseAnnotation.id,
        relation: 'tracked_by',
        target_type: 'jira_issue',
        target_id: 'ENG-42',
        created_at: '2026-12-18 10:00:00',
      },
    ],
  }));
  const repository = new SqlAnnotationRepository({ client });

  const single = await repository.listLinks(baseAnnotation.id);
  assert.equal(single[0].targetId, 'ENG-42');
  assert.equal(single[0].createdAt.toISOString(), '2026-12-18T10:00:00.000Z');
  assert.match(client.calls[0].query, /LIMIT 20$/);

  const batch = await repository.listLinksForAnnotations([baseAnnotation.id]);
  assert.equal(batch.length, 1);
  assert.match(client.calls[1].query, /WHERE annotation_id IN \(\?\)/);
  assert.ok(client.calls[1].query.endsWith('LIMIT 500'));
  assert.deepEqual(client.calls[1].params, [baseAnnotation.id]);
});
