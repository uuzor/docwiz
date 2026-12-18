import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConfluenceSource } from '../src/infrastructure/confluence/confluence-source.js';

const PAGE = {
  id: '4063482',
  type: 'page',
  title: 'Launch plan',
  space: { key: 'solenym', id: '32901' },
  version: {
    number: 7,
    when: '2026-12-15T10:00:00.000Z',
    by: { accountId: '712020:25dd1a4c', displayName: 'Vic Ezealor' },
  },
  body: { storage: { value: '<h2>Risks</h2><p>The launch is blocked on pricing.</p>' } },
  labels: { results: [{ name: 'launch' }] },
};

function sourceReturning(payload, { onPath, pageSize } = {}) {
  const calls = [];
  return {
    calls,
    source: new ConfluenceSource({
      pageSize,
      request: async (path) => {
        calls.push(path);
        if (onPath) return onPath(path);
        return payload;
      },
    }),
  };
}

test('a page becomes a snapshot with space, version and author from metadata', async () => {
  const { source, calls } = sourceReturning(PAGE);

  const snapshot = await source.fetchDocument('4063482');

  assert.match(calls[0], /body\.storage/);
  assert.deepEqual(snapshot.ref, {
    documentId: '4063482',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'Launch plan',
    version: 7,
    updatedAt: '2026-12-15T10:00:00.000Z',
  });
  assert.deepEqual(snapshot.author, { accountId: '712020:25dd1a4c', displayName: 'Vic Ezealor' });
  assert.equal(snapshot.authorSource, 'version_history');
  assert.deepEqual(snapshot.labels, ['launch']);
});

test('a page without an author is stored without one, never with a guess', async () => {
  const anonymous = { ...PAGE, version: { number: 7, when: null } };
  const { source } = sourceReturning(anonymous);

  const snapshot = await source.fetchDocument('4063482');

  assert.deepEqual(snapshot.author, { accountId: null, displayName: null });
});

test('a page with no body is an error, not an empty document', async () => {
  const { source } = sourceReturning({ ...PAGE, body: {} });

  await assert.rejects(() => source.fetchDocument('4063482'), /no storage-format body/);
});

test('a response without a space id is rejected before it reaches the database', async () => {
  const { source } = sourceReturning({ ...PAGE, space: { key: 'solenym' } });

  await assert.rejects(() => source.fetchDocument('4063482'), /missing id, space\.key or space\.id/);
});

test('text extraction keeps paragraphs and drops markup', async () => {
  const { source } = sourceReturning(PAGE);
  const snapshot = await source.fetchDocument('4063482');

  assert.equal(source.extractText(snapshot), 'Risks\nThe launch is blocked on pricing.');
});

test('a requested version is passed through to the API', async () => {
  const { source, calls } = sourceReturning(PAGE);

  await source.fetchDocument('4063482', 5);

  assert.match(calls[0], /version=5/);
});

test('listing walks the space by cursor and stops on a short page', async () => {
  const full = { results: [PAGE, PAGE] };
  const short = { results: [PAGE] };
  const { source } = sourceReturning(null, {
    pageSize: 2,
    onPath: (path) => (path.includes('start=0') ? full : short),
  });

  const first = await source.listDocuments('solenym');
  assert.equal(first.items.length, 2);
  assert.equal(first.nextCursor, '2');

  const second = await source.listDocuments('solenym', first.nextCursor);
  assert.equal(second.items.length, 1);
  assert.equal(second.nextCursor, null, 'a short page ends the walk');
});

test('a failed request surfaces the status instead of returning an empty document', async () => {
  const source = new ConfluenceSource({
    request: async () => {
      throw new Error('Confluence request failed with 403 for /wiki/rest/api/content/1');
    },
  });

  await assert.rejects(() => source.fetchDocument('1'), /403/);
});
