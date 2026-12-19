import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { EXCLUDED_SPACES_KEY } from '../src/core/corpus.js';
import { indexSpace, cursorKey, retireVanishedDocuments, stopKey } from '../src/core/use-cases/index-space.js';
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
    this.ids = Array.from({ length: pages }, (_, index) => `page-${index + 1}`);
    this.pageSize = pageSize;
    this.failOn = new Set(failOn);
    this.listCalls = [];
    this.fetches = [];
  }

  async listDocuments(spaceKey, cursor = null) {
    this.listCalls.push(cursor);
    const start = cursor ? Number(cursor) : 0;
    const end = Math.min(start + this.pageSize, this.ids.length);

    return {
      items: this.ids.slice(start, end).map((documentId) => ({
        documentId,
        sourceKind: 'page',
        spaceKey,
        spaceId: '4063244',
        title: `Page ${documentId}`,
        version: 1,
        updatedAt: NOW.toISOString(),
      })),
      nextCursor: end < this.ids.length ? String(end) : null,
    };
  }

  /** Deletes a page the way Confluence would: it simply stops appearing in the listing. */
  remove(documentId) {
    this.ids = this.ids.filter((id) => id !== documentId);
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

test('a page that vanished from the listing is marked trashed, not left to be cited', async () => {
  const h = harness({ source: new PagingSource({ pages: 5 }) });
  await h.run();

  h.source.remove('page-3');
  const result = await h.run({ now: new Date(NOW.getTime() + 3_600_000) });

  assert.equal(result.retired, 1);
  assert.equal((await h.documents.findById('page-3')).indexState, 'trashed');

  const active = await h.documents.listBySpace('solenym');
  assert.deepEqual(active.map((row) => row.documentId).sort(), ['page-1', 'page-2', 'page-4', 'page-5']);
  assert.equal((await h.spaces.get('solenym')).documentsIndexed, 4, 'the count is pages in the corpus, not pages seen');
});

test('a page created during the crawl is not retired for missing the listing', async () => {
  const h = harness({ source: new PagingSource({ pages: 3 }) });
  await h.run();

  const runStart = new Date(NOW.getTime() + 3_600_000);
  // Written by the analysis path while the sweep runs: the row exists, the listing
  // that began before the page did cannot have seen it, and that is not deletion.
  await h.documents.upsert({
    documentId: 'page-new',
    spaceKey: 'solenym',
    spaceId: '4063244',
    currentVersion: 1,
    indexState: 'indexed',
    updatedAt: runStart,
  });
  h.source.remove('page-2');

  const result = await h.run({ now: runStart });

  assert.equal(result.retired, 1, 'only the genuinely vanished page is retired');
  assert.equal((await h.documents.findById('page-2')).indexState, 'trashed');
  assert.equal((await h.documents.findById('page-new')).indexState, 'indexed');
});

test('a resumed run retires nothing, because it has not seen the rest of the space', async () => {
  const h = harness({ source: new PagingSource({ pages: 5, pageSize: 2 }) });
  await h.run();

  // Force the next run to start at the third page of results, as a budget-killed run would.
  await h.config.set(cursorKey('solenym'), '2');
  const result = await h.run();

  assert.equal(result.resumed, true);
  assert.equal(result.retired, 0, 'the pages before the cursor are unseen, not deleted');
  assert.equal((await h.documents.listBySpace('solenym')).length, 5);
});

test('a run that lost a page to an error retires nothing', async () => {
  const source = new PagingSource({ pages: 3, pageSize: 1, failOn: ['page-2'] });
  const h = harness({ source });
  await h.run();
  assert.equal((await h.documents.listBySpace('solenym')).length, 2);

  const result = await h.run();

  assert.equal(result.complete, false);
  assert.equal(result.retired, 0, 'a page we failed to read is not a page that was deleted');
});

test('a restored page is indexed again and leaves the trashed state', async () => {
  const h = harness({ source: new PagingSource({ pages: 2 }) });
  await h.run();

  h.source.remove('page-2');
  await h.run({ now: new Date(NOW.getTime() + 3_600_000) });
  assert.equal((await h.documents.findById('page-2')).indexState, 'trashed');

  h.source.ids = ['page-1', 'page-2'];
  const restored = await h.run({ now: new Date(NOW.getTime() + 7_200_000) });

  assert.equal(restored.indexed, 1);
  assert.equal((await h.documents.findById('page-2')).indexState, 'indexed');
  assert.equal((await h.corpus.listBlocks('page-2', 1)).length, 2, 'and its blocks are back');
});

test('retirement pages through the whole space, not just the first page of ids', async () => {
  const h = harness({ source: new PagingSource({ pages: 5 }) });
  await h.run();

  const retired = await retireVanishedDocuments({
    spaceKey: 'solenym',
    seen: new Set(['page-1', 'page-5']),
    documentRepository: h.documents,
    now: new Date(NOW.getTime() + 3_600_000),
    pageSize: 2,
  });

  assert.equal(retired, 3);
  assert.deepEqual((await h.documents.listBySpace('solenym')).map((row) => row.documentId), ['page-1', 'page-5']);
  assert.equal((await h.documents.listBySpace('solenym', { state: 'trashed' })).length, 3);
});

test('an empty listing retires nothing, because it is also what a broken listing looks like', async () => {
  const h = harness({ source: new PagingSource({ pages: 3 }) });
  await h.run();

  const broken = {
    listDocuments: async () => ({ items: [], nextCursor: null }),
    fetchDocument: async () => {
      throw new Error('should not be called');
    },
    extractText: () => '',
  };
  const result = await h.run({ source: broken });

  assert.equal(result.complete, true);
  assert.equal(result.retired, 0);
  assert.equal((await h.documents.listBySpace('solenym')).length, 3, 'a glitch must not wipe the corpus');
});

test('Stop halts at the next page of results and keeps the cursor for a resume', async () => {
  const h = harness({ source: new PagingSource({ pages: 5, pageSize: 2 }) });

  // The stop flag is set by the settings screen; the crawl reads it between listing pages.
  await h.config.set(stopKey('solenym'), '1');
  const result = await h.run();

  assert.equal(result.stopped, true);
  assert.equal(result.complete, false);
  assert.equal(result.indexed, 0, 'a stopped run indexes nothing rather than half a page');
  assert.equal(await h.config.get(cursorKey('solenym')), null, 'the cursor still points at the head');
  assert.equal((await h.documents.listBySpace('solenym')).length, 0);

  // Clearing the flag resumes from the same place and finishes the space.
  await h.config.set(stopKey('solenym'), '0');
  const resumed = await h.run();
  assert.equal(resumed.indexed, 5);
  assert.equal(resumed.complete, true);
});
