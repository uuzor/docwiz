import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConfluenceSource } from '../src/infrastructure/confluence/confluence-source.js';

const SPACE = { id: '32901', key: 'solenym', name: 'Solonym' };

const PAGE = {
  id: '4063482',
  status: 'current',
  title: 'Launch plan',
  spaceId: '32901',
  version: { number: 7, createdAt: '2026-12-15T10:00:00.000Z', authorId: '712020:25dd1a4c' },
  body: { storage: { representation: 'storage', value: '<h2>Risks</h2><p>The launch is blocked on pricing.</p>' } },
};

test('listSpaces reads the space picker with the user identity, never the app identity', async () => {
  const calls = [];
  const source = new ConfluenceSource({
    request: async () => {
      throw new Error('the space picker must not call the app-scoped request');
    },
    userRequest: async (path) => {
      calls.push(path);
      return {
        results: [
          { id: 4063244, key: 'solenym', name: 'Solonym', type: 'global' },
          { id: 4063245, key: 'ENG', name: 'Engineering' },
        ],
      };
    },
  });

  const listed = await source.listSpaces();

  assert.equal(calls.length, 1);
  assert.match(calls[0], /^\/wiki\/api\/v2\/spaces\?/);
  assert.deepEqual(listed, {
    items: [
      { spaceId: '4063244', spaceKey: 'solenym', name: 'Solonym', type: 'global' },
      { spaceId: '4063245', spaceKey: 'ENG', name: 'Engineering', type: null },
    ],
    nextCursor: null,
  });
});

function makeSource({ page = PAGE, space = SPACE, spaces = [SPACE], pages = null, pageSize } = {}) {
  const calls = [];
  const source = new ConfluenceSource({
    pageSize,
    request: async (path) => {
      calls.push(path);
      if (path.startsWith('/wiki/api/v2/pages/')) return page;
      if (path.startsWith('/wiki/api/v2/spaces?')) return { results: spaces };
      if (/\/wiki\/api\/v2\/spaces\/[^/]+\/pages/.test(path)) return pages(path);
      if (/\/wiki\/api\/v2\/spaces\/[^/]+$/.test(path)) return space;
      throw new Error(`unexpected path: ${path}`);
    },
  });
  return { source, calls };
}

test('a page becomes a snapshot with space, version and author from metadata', async () => {
  const { source, calls } = makeSource();

  const snapshot = await source.fetchDocument('4063482');

  assert.equal(calls[0], '/wiki/api/v2/pages/4063482?body-format=storage');
  assert.deepEqual(snapshot.ref, {
    documentId: '4063482',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'Launch plan',
    version: 7,
    updatedAt: '2026-12-15T10:00:00.000Z',
  });
  assert.deepEqual(snapshot.author, { accountId: '712020:25dd1a4c', displayName: null });
  assert.equal(snapshot.authorSource, 'version_history');
});

test('a page without an author id is stored without one, never with a guess', async () => {
  const { source } = makeSource({ page: { ...PAGE, version: { number: 7, createdAt: null } } });

  const snapshot = await source.fetchDocument('4063482');

  assert.deepEqual(snapshot.author, { accountId: null, displayName: null });
});

test('a page with no body is an error, not an empty document', async () => {
  const { source } = makeSource({ page: { ...PAGE, body: {} } });

  await assert.rejects(() => source.fetchDocument('4063482'), /no storage-format body/);
});

test('a response without a space id is rejected before it reaches the database', async () => {
  const { page, ...withoutSpace } = PAGE;
  const { source } = makeSource({ page: { ...withoutSpace, spaceId: undefined } });

  await assert.rejects(() => source.fetchDocument('4063482'), /missing spaceId/);
});

test('the space key is resolved once and reused', async () => {
  const { source, calls } = makeSource();

  await source.fetchDocument('4063482');
  await source.fetchDocument('4063482');

  assert.equal(calls.filter((path) => path === '/wiki/api/v2/spaces/32901').length, 1);
});

test('text extraction keeps paragraphs and drops markup', async () => {
  const { source } = makeSource();
  const snapshot = await source.fetchDocument('4063482');

  assert.equal(source.extractText(snapshot), 'Risks\nThe launch is blocked on pricing.');
});

test('the current version may be requested, a historical one is refused rather than faked', async () => {
  const { source } = makeSource();

  assert.equal((await source.fetchDocument('4063482', 7)).ref.version, 7);
  await assert.rejects(
    () => source.fetchDocument('4063482', 5),
    /cannot read the body of page 4063482 at version 5/,
  );
});

test('listing resolves the space id and follows the cursor the API hands back', async () => {
  const next = 'https://example.atlassian.net/wiki/api/v2/spaces/32901/pages?cursor=abc123&limit=2';
  const { source, calls } = makeSource({
    pageSize: 2,
    pages: (path) =>
      path.includes('cursor=abc123')
        ? { results: [PAGE] }
        : { results: [PAGE, PAGE], _links: { next } },
  });

  const first = await source.listDocuments('solenym');
  assert.equal(first.items.length, 2);
  assert.equal(first.items[0].spaceKey, 'solenym');
  assert.equal(first.nextCursor, 'abc123');
  assert.match(calls[0], /\/wiki\/api\/v2\/spaces\?keys=solenym/);
  assert.match(calls[1], /\/wiki\/api\/v2\/spaces\/32901\/pages\?limit=2$/);

  const second = await source.listDocuments('solenym', first.nextCursor);
  assert.equal(second.items.length, 1);
  assert.equal(second.nextCursor, null, 'no next link ends the walk');
});

test('a failed request surfaces the status instead of returning an empty document', async () => {
  const source = new ConfluenceSource({
    request: async () => {
      throw new Error('Confluence request failed with 403 for /wiki/api/v2/pages/1');
    },
  });

  await assert.rejects(() => source.fetchDocument('1'), /403/);

  const missing = new ConfluenceSource({
    request: async () => {
      throw Object.assign(new Error('Confluence request failed with 404'), {
        status: 404,
        code: 'page_not_found',
      });
    },
  });
  await assert.rejects(
    () => missing.fetchDocument('1'),
    (error) => error.status === 404 && error.code === 'page_not_found',
  );

  const broken = new ConfluenceSource({
    request: async () => {
      throw Object.assign(new Error('Confluence request failed with 503'), {
        status: 503,
        code: 'confluence_request_failed',
      });
    },
  });
  await assert.rejects(
    () => broken.fetchDocument('1'),
    (error) => error.status === 503 && error.code === 'confluence_request_failed',
  );
});

test('labels come from the page label endpoint, and personal ones are skipped', async () => {
  const calls = [];
  const source = new ConfluenceSource({
    request: async (path) => {
      calls.push(path);
      if (path === '/wiki/api/v2/pages/4063482?body-format=storage') return PAGE;
      if (path === '/wiki/api/v2/spaces/32901') return SPACE;
      if (path.startsWith('/wiki/api/v2/pages/4063482/labels')) {
        return {
          results: [
            { id: '1', name: 'confidential', prefix: 'global' },
            { id: '2', name: 'mine', prefix: 'my' },
            { id: '3', name: 'pii', prefix: 'global' },
          ],
        };
      }
      throw new Error(`unexpected path: ${path}`);
    },
  });

  const snapshot = await source.fetchDocument('4063482');

  assert.deepEqual(snapshot.labels, ['confidential', 'pii']);
  assert.ok(calls.some((path) => path.startsWith('/wiki/api/v2/pages/4063482/labels')));
});

test('a failed label read leaves the page without labels rather than failing the analysis', async () => {
  const source = new ConfluenceSource({
    request: async (path) => {
      if (path === '/wiki/api/v2/pages/4063482?body-format=storage') return PAGE;
      if (path === '/wiki/api/v2/spaces/32901') return SPACE;
      if (path.startsWith('/wiki/api/v2/pages/4063482/labels')) throw new Error('403 Forbidden');
      throw new Error(`unexpected path: ${path}`);
    },
  });

  const snapshot = await source.fetchDocument('4063482');

  assert.deepEqual(snapshot.labels, []);
  assert.match(snapshot.bodyStorage, /launch is blocked/);
});
