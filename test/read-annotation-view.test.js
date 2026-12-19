import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isSchemaMissingError, readAnnotationView } from '../src/core/use-cases/read-annotation-view.js';

/**
 * The exact shape Forge SQL throws, copied from a production log. The MySQL error is nested
 * under `context.debug`, which is why a top-level-only check silently fails.
 */
function forgeMissingTableError(table) {
  return Object.assign(new Error('Unknown SQL execution error'), {
    code: 'SQL_EXECUTION_ERROR',
    context: {
      debug: {
        code: 'ER_NO_SUCH_TABLE',
        errno: 1146,
        sqlState: '42S02',
        sqlMessage: `Table 'a102a3ea77ff40ce85c8be8020721df_forge_ff4a74cb4ab646dda23ad2c2ca.${table}' doesn't exist`,
      },
    },
  });
}
import { InMemoryAnnotationRepository, InMemoryDocumentRepository } from '../src/infrastructure/memory/repositories.js';

const document = {
  documentId: '4063482',
  analyzedVersion: 1,
  title: 'solenym',
};

const ALLOW = async () => true;

function harness({ documents, annotations, canReadDocument = ALLOW }) {
  return readAnnotationView({
    documentId: '4063482',
    documentRepository: documents,
    annotationRepository: annotations,
    canReadDocument,
  });
}

test('a page the reader cannot open returns a restricted view without touching the store', async () => {
  let read = false;
  const view = await harness({
    documents: { findById: async () => { read = true; return document; } },
    annotations: { listByDocument: async () => { read = true; return []; } },
    canReadDocument: async () => false,
  });

  assert.equal(view.status, 'restricted');
  assert.deepEqual(view.annotations, []);
  assert.equal(view.documentTitle, undefined, 'restricted must not leak the title');
  assert.equal(read, false, 'access is checked before any row is read');
});

test('an authorization failure fails closed', async () => {
  const view = await harness({
    documents: new InMemoryDocumentRepository(),
    annotations: new InMemoryAnnotationRepository(),
    canReadDocument: async () => {
      throw new Error('authorize unavailable');
    },
  });

  assert.equal(view.status, 'restricted');
});

test('a read path without an authorization function refuses to run', async () => {
  await assert.rejects(
    () =>
      readAnnotationView({
        documentId: '4063482',
        documentRepository: new InMemoryDocumentRepository(),
        annotationRepository: new InMemoryAnnotationRepository(),
      }),
    /canReadDocument/,
  );
});

test('a fresh install with no tables reads as "not analyzed", not as an error', async () => {
  const missing = forgeMissingTableError('documents');

  const view = await harness({
    documents: { findById: async () => { throw missing; } },
    annotations: new InMemoryAnnotationRepository(),
  });

  assert.equal(view.status, 'not_analyzed');
});

test('a page that was never analyzed reads as "not analyzed"', async () => {
  const view = await harness({
    documents: new InMemoryDocumentRepository(),
    annotations: new InMemoryAnnotationRepository(),
  });

  assert.equal(view.status, 'not_analyzed');
});

test('an analyzed page reads back its current-version annotations', async () => {
  const documents = new InMemoryDocumentRepository();
  const annotations = new InMemoryAnnotationRepository();
  await documents.upsert(document);
  await annotations.upsertAnalysis({
    id: 'a1',
    documentId: '4063482',
    versionNumber: 1,
    category: 'risk',
    priority: 'high',
    status: 'inferred',
    confidence: 0.9,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart: 0,
    spanEnd: 10,
    quoteHash: 'b'.repeat(64),
    quoteExcerpt: 'the launch',
    authorAccountId: '712020:25dd1a4c',
    authorSource: 'version_history',
    createdAt: new Date('2026-12-17T09:00:00.000Z'),
    supersededBy: null,
  });

  const view = await harness({ documents, annotations });

  assert.equal(view.status, 'ok');
  assert.equal(view.annotations.length, 1);
  assert.equal(view.annotations[0].authorAccountId, '712020:25dd1a4c');
});

test('the verifier behind a human status is resolved from its verdict event', async () => {
  const documents = new InMemoryDocumentRepository();
  const annotations = new InMemoryAnnotationRepository();
  await documents.upsert(document);
  await annotations.upsertAnalysis({
    id: 'a1',
    documentId: '4063482',
    versionNumber: 1,
    category: 'risk',
    priority: 'high',
    status: 'inferred',
    confidence: 0.9,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart: 0,
    spanEnd: 10,
    quoteHash: 'b'.repeat(64),
    quoteExcerpt: 'the launch',
    authorAccountId: '712020:author',
    authorSource: 'version_history',
    createdAt: new Date('2026-12-17T09:00:00.000Z'),
    supersededBy: null,
  });
  await annotations.recordVerdict('a1', {
    status: 'verified',
    actorAccountId: '712020:verifier',
    at: new Date('2026-12-18T10:00:00.000Z'),
  });

  const view = await harness({ documents, annotations });
  assert.equal(view.annotations[0].status, 'verified');
  assert.deepEqual(view.annotations[0].verdict, {
    actorAccountId: '712020:verifier',
    at: '2026-12-18T10:00:00.000Z',
  });
});

test('a real database failure is not hidden behind an empty state', async () => {
  const timeout = Object.assign(new Error('QUERY_TIMED_OUT'), { code: 'QUERY_TIMED_OUT' });

  await assert.rejects(
    () => harness({ documents: { findById: async () => { throw timeout; } }, annotations: new InMemoryAnnotationRepository() }),
    /QUERY_TIMED_OUT/,
  );
});

test('missing-table detection covers the driver codes and messages', () => {
  assert.equal(isSchemaMissingError({ code: 'ER_NO_SUCH_TABLE' }), true);
  assert.equal(isSchemaMissingError(forgeMissingTableError('annotations')), true, 'the shape Forge actually throws');
  assert.equal(isSchemaMissingError(new Error("Table 'x.y' doesn't exist")), true);
  assert.equal(isSchemaMissingError(new Error('no such table: y')), true);
  assert.equal(isSchemaMissingError(new Error('QUERY_TIMED_OUT')), false);
  assert.equal(isSchemaMissingError(null), false);
  assert.equal(
    isSchemaMissingError({ code: 'SQL_EXECUTION_ERROR', message: 'Unknown SQL execution error' }),
    false,
    'a wrapped error with no detail is not assumed to be a missing table',
  );
});
