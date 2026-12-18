import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { EXCLUDED_SPACES_KEY } from '../src/core/corpus.js';
import { indexSpace, cursorKey } from '../src/core/use-cases/index-space.js';
import { storageToText } from '../src/infrastructure/confluence/storage-text.js';
import { DocumentSource } from '../src/ports/content-port.js';
import {
  InMemoryConfigRepository,
  InMemoryCorpusRepository,
  InMemoryDocumentRepository,
  InMemorySpaceRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T09:00:00.000Z');
const AUTHOR = { accountId: '712020:author', displayName: 'Dana Okafor' };

/**
 * A paginating source, because the crawl's whole point is what happens between pages. FixtureSource
 * returns everything in one call, so it cannot exercise a cursor.
 */
class PagingSource extends DocumentSource {
  constructor({ pages = 5, pageSize = 2, failOn = [] } = {}) {
    super();
    this.total = pages;
    this.pageSize = pageSize;
    this.failOn = new Set(failOn);
    this.listCalls = [];
    this.fetches = [];
  }

  async listDocuments(spaceKey, cursor = null) {
    this.listCalls.push(cursor);
    const start = cursor ? Number(cursor) : 0;
    const end = Math.min(start + this.pageSize, this.total);

    return {
      items: Array.from({ length: end - start }, (_, index) => {
        const ordinal = start + index;
        return {
          documentId: `page-${ordinal + 1}`,
          sourceKind: 'page',
          spaceKey,
          spaceId: '4063244',
          title: `Page ${ordinal + 1}`,
          version: 1,
          updatedAt: NOW.toISOString(),
        };
      }),
      nextCursor: end < this.total ? String(end) : null,
    };
  }

  async fetchDocument(documentId) {
    if (this.failOn.has(documentId)) throw new Error(`cannot read ${documentId}`);
    this.fetches.push(documentId);
    return {
      ref: {
        documentId,
        sourceKind: 'page',
        spaceKey: 'solenym',
        spaceId: '4063244',
        title: `Page ${documentId}`,
        version: 1,
        updatedAt: NOW.toISOString(),
      },
      bodyStorage: `<p>${documentId} decision text.</p><p>Second paragraph of ${documentId}.</p>`,
      author: AUTHOR,
      authorSource: 'version_history',
      labels: [],
    };
  }

  extractText(snapshot) {
    return storageToText(snapshot.bodyStorage);
  }
}

function harness({ source = new PagingSource(), config = new InMemoryConfigRepository() } = {}) {
  const documents = new InMemoryDocumentRepository();
  const corpus = new InMemoryCorpusRepository();
  const spaces = new InMemorySpaceRepository();

  return {
    source,
    config,
    documents,
    corpus,
    spaces,
    run: (overrides = {}) =>
      indexSpace({
        spaceKey: 'solenym',
        source,
        documentRepository: documents,
        corpusRepository: corpus,
        spaceRepository: spaces,
        configRepository: config,
        now: NOW,
        ...overrides,
      }),
  };
}

test('every page in the space lands indexed, with blocks and a version, and no model is called', async () => {
  const h = harness({ source: new PagingSource({ pages: 5 }) });

  const result = await h.run();

  assert.equal(result.indexed, 5);
  assert.equal(result.failed, 0);
  assert.equal(result.complete, true);
  assert.equal(result.blocks, 10);

  for (let ordinal = 1; ordinal <= 5; ordinal += 1) {
    const document = await h.documents.findById(`page-${ordinal}`);
    assert.equal(document.indexState, 'indexed');
    assert.equal((await h.corpus.listBlocks(`page-${ordinal}`, 1)).length, 2);
  }

  const space = await h.spaces.get('solenym');
  assert.equal(space.state, 'idle');
  assert.equal(space.lastRunState, 'complete');
  assert.equal(space.documentsIndexed, 5);
  assert.equal(space.lastFullRun, NOW);
});

test('the crawl cannot spend credits: the index path has no model in it', async () => {
  const sources = [
    new URL('../src/core/use-cases/index-space.js', import.meta.url),
    new URL('../src/core/use-cases/index-document.js', import.meta.url),
    new URL('../src/handlers/schedules/index-spaces.js', import.meta.url),
  ];

  for (const url of sources) {
    const source = await readFile(url, 'utf8');
    assert.doesNotMatch(source, /@forge\/llm|LlmAdapter|createLlm/, `${url.pathname} must not reach a model`);
  }
});

test('a run that hits its budget keeps the cursor, and the next run resumes instead of restarting', async () => {
  const h = harness({ source: new PagingSource({ pages: 5, pageSize: 2 }) });

  // Three clock reads: the start, the first loop condition, the second. The budget covers exactly
  // one page of results.
  const ticks = [0, 0, 10_000];
  const clock = () => ticks.shift() ?? 10_000;

  const first = await h.run({ budgetMs: 5_000, clock });

  assert.equal(first.complete, false);
  assert.equal(first.indexed, 2, 'only the first page of results was read');
  assert.equal(await h.config.get(cursorKey('solenym')), '2', 'the cursor survives the run');

  const second = await h.run();

  assert.equal(h.source.listCalls[0], null);
  assert.equal(h.source.listCalls[1], '2', 'the second run continues from the saved cursor');
  assert.equal(second.indexed, 3);
  assert.equal(second.complete, true);
  assert.equal(await h.config.get(cursorKey('solenym')), '', 'a finished crawl clears its cursor');
});

test('a second run over unchanged pages does no work and costs no request', async () => {
  const h = harness({ source: new PagingSource({ pages: 4 }) });
  await h.run();
  const fetches = h.source.fetches.length;

  const again = await h.run();

  assert.equal(again.indexed, 0);
  assert.equal(again.skipped, 4);
  assert.equal(again.complete, true);
  assert.equal(h.source.fetches.length, fetches, 'an unchanged page is not fetched');
});

test('an excluded space is skipped before a single page is read', async () => {
  const config = new InMemoryConfigRepository({ [EXCLUDED_SPACES_KEY]: '["solenym"]' });
  const h = harness({ config });

  const result = await h.run();

  assert.equal(result.claimed, false);
  assert.equal(result.reason, 'space_excluded');
  assert.deepEqual(h.source.listCalls, []);
  assert.equal(await h.spaces.get('solenym'), null, 'an excluded space is not even recorded');
});

test('a crawl that is already running is refused, not duplicated', async () => {
  const h = harness();

  // A live run holds the claim: state indexing, run state running, updated a moment ago.
  await h.spaces.claimRun({ spaceKey: 'solenym', at: NOW, staleAfterMs: 30 * 60 * 1000 });

  const second = await h.run();

  assert.equal(second.claimed, false);
  assert.equal(second.reason, 'already_running');
  assert.deepEqual(h.source.listCalls, [], 'the refused run reads nothing');
});

test('a run older than the stale window is claimable again', async () => {
  const h = harness();
  await h.run({ budgetMs: 0, clock: () => 0 });

  const later = new Date(NOW.getTime() + 60 * 60 * 1000);
  const result = await h.run({ now: later, staleAfterMs: 30 * 60 * 1000 });

  assert.equal(result.claimed, true, 'a dead run must not block the space forever');
  assert.equal(result.complete, true);
});

test('one unreadable page does not stop the crawl, and the run is reported as partial', async () => {
  const h = harness({ source: new PagingSource({ pages: 3, pageSize: 1, failOn: ['page-2'] }) });

  const result = await h.run();

  assert.equal(result.indexed, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.complete, false);
  assert.deepEqual(result.failures, [{ documentId: 'page-2', error: 'cannot read page-2' }]);

  const space = await h.spaces.get('solenym');
  assert.equal(space.lastRunState, 'partial');
  assert.equal(space.lastError, '1 page(s) failed');
  assert.ok(!(await h.config.get(cursorKey('solenym'))), 'the cursor is cleared so the failure is retried');
});
