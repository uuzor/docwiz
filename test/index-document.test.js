import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DocumentSource } from '../src/ports/content-port.js';
import { indexDocument, writeIndexedVersion } from '../src/core/use-cases/index-document.js';
import { storageToText } from '../src/infrastructure/confluence/storage-text.js';
import {
  InMemoryCorpusRepository,
  InMemoryDocumentRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T09:00:00.000Z');
const AUTHOR = { accountId: '712020:author', displayName: 'Dana Okafor' };

const BODY = [
  '<h2>Decision</h2>',
  '<p>We will adopt the managed search service and retire the bespoke index.</p>',
  '<p>See <ac:link><ri:page ri:content-title="ADR-009" ri:content-id="8200001" /><ac:link-body>ADR-009</ac:link-body></ac:link> for the superseded decision.</p>',
].join('');

class FakeSource extends DocumentSource {
  constructor({ version = 3, bodyStorage = BODY, author = AUTHOR, failOn = [] } = {}) {
    super();
    this.version = version;
    this.bodyStorage = bodyStorage;
    this.author = author;
    this.failOn = new Set(failOn);
    this.fetches = 0;
  }

  async fetchDocument(documentId) {
    if (this.failOn.has(documentId)) throw new Error(`cannot read ${documentId}`);
    this.fetches += 1;
    return {
      ref: {
        documentId,
        sourceKind: 'page',
        spaceKey: 'solenym',
        spaceId: '4063244',
        title: 'ADR-014',
        version: this.version,
        updatedAt: NOW.toISOString(),
      },
      bodyStorage: this.bodyStorage,
      author: this.author,
      authorSource: 'version_history',
      labels: [],
    };
  }

  extractText(snapshot) {
    return storageToText(snapshot.bodyStorage);
  }
}

function harness({ source = new FakeSource() } = {}) {
  const documents = new InMemoryDocumentRepository();
  const corpus = new InMemoryCorpusRepository();
  const ref = { documentId: '8200005', sourceKind: 'page', spaceKey: 'solenym', spaceId: '4063244', title: 'ADR-014', version: source.version };

  return {
    source,
    documents,
    corpus,
    ref,
    // The ref is rebuilt per run because the listing, not the caller, carries the version.
    run: (overrides = {}) =>
      indexDocument({
        ref: { ...ref, version: source.version },
        source,
        documentRepository: documents,
        corpusRepository: corpus,
        now: NOW,
        ...overrides,
      }),
  };
}

test('a page is indexed into blocks, links, a version row and an indexed document', async () => {
  const h = harness();
  const result = await h.run();

  assert.equal(result.skipped, false);
  assert.equal(result.blocks, 3);
  assert.equal(result.links, 1);

  const blocks = await h.corpus.listBlocks('8200005', 3);
  assert.deepEqual(
    blocks.map((block) => [block.id, block.kind, block.text.slice(0, 20)]),
    [
      ['b1', 'heading', 'Decision'],
      ['b2', 'paragraph', 'We will adopt the ma'],
      ['b3', 'paragraph', 'See ADR-009 for the '],
    ],
  );
  assert.equal(blocks[0].entities.length, 0);
  assert.equal(blocks[2].entities.length, 0);

  const links = await h.corpus.listLinks('8200005', 3);
  assert.equal(links[0].targetDocumentId, '8200001');
  assert.equal(links[0].resolved, true);

  const versions = await h.corpus.listVersions('8200005');
  assert.equal(versions.length, 1);
  assert.equal(versions[0].authorAccountId, AUTHOR.accountId);
  assert.equal(versions[0].authorSource, 'version_history');

  const document = await h.documents.findById('8200005');
  assert.equal(document.indexState, 'indexed');
  assert.equal(document.currentVersion, 3);
  assert.equal(document.indexedAt, NOW);
  assert.match(document.contentHash, /^[0-9a-f]{64}$/);
});

test('the same version is skipped without fetching the body again', async () => {
  const h = harness();
  await h.run();
  const firstFetches = h.source.fetches;

  const second = await h.run();

  assert.equal(second.skipped, true);
  assert.equal(second.reason, 'unchanged');
  assert.equal(h.source.fetches, firstFetches, 'an unchanged page must not cost a request');
});

test('a version bump with identical text keeps the blocks and moves the marker', async () => {
  const h = harness();
  await h.run();

  h.source.version = 4;
  const result = await h.run();

  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'same_content');
  assert.equal(result.blocks, 3, 'the rows are rewritten under the new version, not just the marker moved');
  assert.equal((await h.documents.findById('8200005')).currentVersion, 4, 'the page is now at 4');
  assert.equal((await h.corpus.listBlocks('8200005', 4)).length, 3, 'the current version has its own blocks');
  assert.equal((await h.corpus.listBlocks('8200005', 3)).length, 3, 'the old version rows remain as history');
  assert.deepEqual(
    (await h.corpus.listVersions('8200005')).map((row) => row.versionNumber),
    [4, 3],
    'the new version gets a history row under its own number',
  );
});

test('a version whose author is unknown is indexed without inventing one', async () => {
  const h = harness({ source: new FakeSource({ author: null }) });
  await h.run();

  assert.deepEqual(await h.corpus.listVersions('8200005'), [], 'no history row is better than a wrong author');
  assert.equal((await h.documents.findById('8200005')).indexState, 'indexed', 'the page is still searchable');
});

test('a page whose block write failed is left unindexed, so the next run retries it', async () => {
  const h = harness();
  const write = h.corpus.replaceDocumentVersion.bind(h.corpus);
  h.corpus.replaceDocumentVersion = async () => {
    throw new Error('QUERY_TIMED_OUT');
  };

  await assert.rejects(() => h.run(), /QUERY_TIMED_OUT/);
  assert.equal((await h.documents.findById('8200005')).indexState, 'indexing');

  h.corpus.replaceDocumentVersion = write;
  const recovered = await h.run();
  assert.equal(recovered.skipped, false, 'a page left in indexing is re-indexed, never trusted');
  assert.equal((await h.documents.findById('8200005')).indexState, 'indexed');
});

test('a page with no text is indexed as empty rather than failing forever', async () => {
  const h = harness({ source: new FakeSource({ bodyStorage: '<p> </p>' }) });
  const result = await h.run();

  assert.equal(result.skipped, false);
  assert.equal(result.blocks, 0);
  assert.equal((await h.documents.findById('8200005')).indexState, 'indexed');
});

test('a late run for an older version does not move the corpus backwards', async () => {
  const h = harness();
  h.source.version = 5;
  await h.run();

  const older = await writeIndexedVersion({
    documentId: '8200005',
    snapshot: {
      ref: { documentId: '8200005', sourceKind: 'page', spaceKey: 'solenym', spaceId: '4063244', title: 'ADR-014', version: 3, updatedAt: NOW.toISOString() },
      bodyStorage: '<p>Older text.</p>',
      author: AUTHOR,
      authorSource: 'version_history',
    },
    text: 'Older text.',
    documentRepository: h.documents,
    corpusRepository: h.corpus,
    now: NOW,
  });

  assert.equal(older.skipped, true);
  assert.equal(older.reason, 'older_version');
  assert.equal((await h.documents.findById('8200005')).currentVersion, 5);
  assert.equal((await h.corpus.listBlocks('8200005', 5)).length, 3, 'the current blocks are untouched');
  assert.deepEqual(await h.corpus.listBlocks('8200005', 3), [], 'and the old version is not written');
});

test('page labels are stored with the page, so the sensitivity chip needs no second read', async () => {
  class LabelledSource extends FakeSource {
    async fetchDocument(documentId) {
      return { ...(await super.fetchDocument(documentId)), labels: ['confidential', 'draft'] };
    }
  }

  const { documents, corpus, ref } = harness({ source: new LabelledSource() });
  await indexDocument({ ref, source: new LabelledSource(), documentRepository: documents, corpusRepository: corpus, now: NOW });

  const stored = await documents.findById(ref.documentId);
  assert.deepEqual(stored.labels, ['confidential', 'draft']);
});

test('a page whose version has not moved still gets its labels read, once', async () => {
  const source = new FakeSource();
  let labelReads = 0;
  source.fetchLabels = async () => {
    labelReads += 1;
    return ['legal'];
  };

  const { documents, corpus, ref } = harness({ source });
  await indexDocument({ ref, source, documentRepository: documents, corpusRepository: corpus, now: NOW });

  // Simulate a page indexed before labels were collected.
  const stored = await documents.findById(ref.documentId);
  stored.labels = null;

  const first = await indexDocument({ ref, source, documentRepository: documents, corpusRepository: corpus, now: NOW });
  const second = await indexDocument({ ref, source, documentRepository: documents, corpusRepository: corpus, now: NOW });

  assert.equal(first.labelsBackfilled, true);
  assert.equal(second.labelsBackfilled, false, 'a second sweep must not re-read labels it already has');
  assert.equal(labelReads, 1);
  assert.deepEqual((await documents.findById(ref.documentId)).labels, ['legal']);
});

test('a source that cannot read labels leaves the stored set alone', async () => {
  const source = new FakeSource();
  const { documents, corpus, ref } = harness({ source });
  await indexDocument({ ref, source, documentRepository: documents, corpusRepository: corpus, now: NOW });

  const stored = await documents.findById(ref.documentId);
  stored.labels = ['pii'];

  const result = await indexDocument({ ref, source, documentRepository: documents, corpusRepository: corpus, now: NOW });

  assert.equal(result.labelsBackfilled, false);
  assert.deepEqual((await documents.findById(ref.documentId)).labels, ['pii']);
});
