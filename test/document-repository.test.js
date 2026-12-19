import assert from 'node:assert/strict';
import { test } from 'node:test';

import parserPackage from 'node-sql-parser';

import { formatDbTimestamp, parseDbTimestamp } from '../src/infrastructure/storage/sql/mappers.js';
import {
  SqlDocumentRepository,
  toDocument,
} from '../src/infrastructure/storage/sql/repositories/document-repository.js';

const { Parser } = parserPackage;
const NOW = new Date('2026-12-17T09:00:00.000Z');

/** Records every statement and answers from a script, so no database is needed. */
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
        async execute() {
          return responder(query, statement.params, calls.length - 1);
        },
      };
      return statement;
    },
  };
}

const baseDocument = {
  documentId: '8200001',
  sourceKind: 'page',
  containerId: null,
  spaceKey: 'solenym',
  spaceId: '32901',
  title: 'Vendor Agreement — Northwind Analytics (2026)',
  fileName: null,
  mimeType: null,
  byteSize: null,
  tokenEstimate: 480,
  currentVersion: 7,
  analyzedVersion: null,
  contentHash: null,
  snapshotRef: null,
  indexState: 'pending',
  indexedAt: null,
  lastAnalyzedAt: null,
  updatedAt: new Date('2026-11-04T09:12:00.000Z'),
};

test('upsert inserts a new document', async () => {
  const client = fakeClient();
  const repository = new SqlDocumentRepository({ client });

  assert.equal(await repository.upsert(baseDocument), 'inserted');
  assert.equal(client.calls.length, 1);
  assert.match(client.calls[0].query, /^INSERT INTO documents/);
  assert.equal(client.calls[0].params[0], '8200001');
});

test('upsert falls back to a full-row update on duplicate key', async () => {
  const client = fakeClient((query) => {
    if (query.startsWith('INSERT')) {
      throw Object.assign(new Error('Duplicate entry'), { debug: { code: 'ER_DUP_ENTRY' } });
    }
    return { rows: [] };
  });
  const repository = new SqlDocumentRepository({ client });

  assert.equal(await repository.upsert(baseDocument), 'updated');
  assert.equal(client.calls.length, 2);
  assert.match(client.calls[1].query, /^UPDATE documents SET/);
  assert.equal(client.calls[1].params.at(-1), '8200001');
});

test('upsert does not swallow unrelated failures', async () => {
  const client = fakeClient(() => {
    throw Object.assign(new Error('policy'), { code: 'SQL_POLICY_VIOLATION' });
  });
  const repository = new SqlDocumentRepository({ client });

  await assert.rejects(() => repository.upsert(baseDocument), /policy/);
});

test('every statement binds exactly one parameter per placeholder', async () => {
  const client = fakeClient(() => ({ rows: [] }));
  const repository = new SqlDocumentRepository({ client });

  await repository.upsert(baseDocument);
  await repository.findById('8200001');
  await repository.listBySpace('solenym', { limit: 10 });
  await repository.listBySpace('solenym', { state: 'pending' });
  await repository.markIndexed('8200001', { version: 7, contentHash: 'a'.repeat(64), at: NOW });
  await repository.markAnalyzed('8200001', { version: 7, at: NOW });
  await repository.countByState('solenym');

  for (const { query, params } of client.calls) {
    const placeholders = query.split('?').length - 1;
    assert.equal(placeholders, params.length, `placeholder mismatch: ${query}`);
  }
});

test('statements are valid MySQL and never use SELECT *', async () => {
  const client = fakeClient(() => ({ rows: [] }));
  const repository = new SqlDocumentRepository({ client });
  await repository.findById('8200001');
  await repository.listBySpace('solenym');
  await repository.countByState('solenym');

  const parser = new Parser();
  for (const { query } of client.calls) {
    assert.doesNotMatch(query, /select\s+\*/i, 'explicit columns keep the payload stable');
    assert.ok(parser.astify(query, { database: 'mysql' }));
  }
});

test('listBySpace clamps the page size and filters by state when asked', async () => {
  const client = fakeClient(() => ({ rows: [] }));
  const repository = new SqlDocumentRepository({ client });

  // Forge rejects a placeholder in LIMIT, so the bound is part of the statement.
  await repository.listBySpace('solenym', { limit: 10_000 });
  assert.match(client.calls[0].query, /ORDER BY document_id LIMIT 500$/);
  assert.deepEqual(client.calls[0].params, ['solenym']);

  await repository.listBySpace('solenym', { state: 'pending', limit: 0 });
  assert.match(client.calls[1].query, /index_state = \?/);
  assert.match(client.calls[1].query, /LIMIT 200$/);
  assert.deepEqual(client.calls[1].params, ['solenym', 'pending']);
});

test('findById returns null when the row is absent', async () => {
  const repository = new SqlDocumentRepository({ client: fakeClient(() => ({ rows: [] })) });
  assert.equal(await repository.findById('missing'), null);
});

test('countByState converts Forge SQL string counts to numbers', async () => {
  const repository = new SqlDocumentRepository({
    client: fakeClient(() => ({
      rows: [
        { index_state: 'indexed', total: '12' },
        { index_state: 'pending', total: '3' },
      ],
    })),
  });

  assert.deepEqual(await repository.countByState('solenym'), { indexed: 12, pending: 3 });
});

test('row mapping turns DATETIME strings into UTC Dates and keeps nulls', () => {
  const document = toDocument({
    document_id: '8200001',
    source_kind: 'page',
    container_id: null,
    space_key: 'solenym',
    space_id: '32901',
    title: 'Vendor Agreement',
    file_name: null,
    mime_type: null,
    byte_size: null,
    token_estimate: '480',
    current_version: 7,
    analyzed_version: null,
    content_hash: null,
    snapshot_ref: null,
    index_state: 'pending',
    indexed_at: null,
    last_analyzed_at: null,
    updated_at: '2026-11-04 09:12:00',
  });

  assert.equal(document.updatedAt.toISOString(), '2026-11-04T09:12:00.000Z');
  assert.equal(document.indexedAt, null);
  assert.equal(document.tokenEstimate, 480);
  assert.equal(document.currentVersion, 7);
});

test('timestamps round-trip through the database format', () => {
  const date = new Date('2026-11-04T09:12:00.000Z');
  assert.equal(formatDbTimestamp(date), '2026-11-04 09:12:00');
  assert.equal(parseDbTimestamp('2026-11-04 09:12:00').toISOString(), date.toISOString());
  assert.equal(parseDbTimestamp('2026-11-04T09:12:00.000Z').toISOString(), date.toISOString());
  assert.throws(() => parseDbTimestamp('not-a-date'), /Invalid timestamp/);
});

test('marking a document requires an explicit instant, so a retry records the same time', async () => {
  const repository = new SqlDocumentRepository({ client: fakeClient(() => ({ rows: [] })) });

  await assert.rejects(() => repository.markIndexed('8200001', { version: 7 }), /explicit Date/);
  await assert.rejects(() => repository.markAnalyzed('8200001', { version: 7 }), /explicit Date/);
});
