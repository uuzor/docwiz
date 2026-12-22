import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AUTHOR_SOURCES, SOURCE_KINDS, assertDocumentSource } from '../src/ports/content-port.js';
import { FixtureSource, storageToText } from '../src/infrastructure/confluence/fixture-source.js';
import { CORPUS_DIR, loadExpected } from './fixtures/index.js';

const source = assertDocumentSource(new FixtureSource(CORPUS_DIR));

test('fixture source lists the golden corpus', async () => {
  const { items, nextCursor } = await source.listDocuments('solenym');
  assert.equal(items.length, 5);
  assert.equal(nextCursor, null);
  for (const item of items) {
    assert.ok(item.documentId);
    assert.ok(SOURCE_KINDS.includes(item.sourceKind));
    assert.ok(item.version >= 1);
    assert.match(item.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  }
});

test('fetchDocument returns attribution that is read, not invented', async () => {
  const snapshot = await source.fetchDocument('8200001');
  assert.equal(snapshot.ref.documentId, '8200001');
  assert.equal(snapshot.author.displayName, 'Priya Raman');
  assert.equal(snapshot.authorSource, 'version_history');
  assert.ok(AUTHOR_SOURCES.includes(snapshot.authorSource));
  assert.ok(snapshot.labels.includes('procurement'));
});

test('fetchDocument rejects unknown documents and versions', async () => {
  await assert.rejects(() => source.fetchDocument('nope'), /Unknown document/);
  await assert.rejects(() => source.fetchDocument('8200001', 99), /Unknown version/);
});

test('extractText preserves the facts the model must find', async () => {
  const text = source.extractText(await source.fetchDocument('8200001'));
  assert.match(text, /90 days written notice/);
  assert.match(text, /\$84,000/);
  assert.match(text, /\$250,000/);
  assert.doesNotMatch(text, /<[a-z/][^>]*>/i, 'no markup leaks into the prompt');
});

test('storageToText decodes the entities Confluence writes for typographic characters', () => {
  // A page typed in the editor arrives with these, and left undecoded they reach the model and the
  // stored quote as the literal text "&rsquo;".
  assert.equal(storageToText('<p>Company&rsquo;s plan &mdash; final</p>'), 'Company\u2019s plan \u2014 final');
  assert.equal(storageToText('<p>&ldquo;quoted&rdquo; &hellip; &bull;</p>'), '\u201cquoted\u201d \u2026 \u2022');
  assert.equal(storageToText('<p>&#8212; and &#x2014; and &#39;</p>'), '\u2014 and \u2014 and \'');
});

test('storageToText decodes once, and leaves a name it does not know alone', () => {
  assert.equal(storageToText('<p>&amp;lt;</p>'), '&lt;');
  assert.equal(storageToText('<p>&foo; 100&amp; up</p>'), '&foo; 100& up');
});

test('storageToText keeps paragraph boundaries and decodes entities', () => {
  assert.equal(storageToText('<p>a &amp; b</p><p>c</p>'), 'a & b\nc');
  assert.equal(storageToText('<h2>Term</h2><p>Body</p>'), 'Term\nBody');
});

test('golden expectations stay aligned with the corpus', async () => {
  for (const documentId of ['8200001', '8200002']) {
    const expected = await loadExpected(documentId);
    assert.ok(expected, `missing expectations for ${documentId}`);
    const snapshot = await source.fetchDocument(documentId);
    const text = source.extractText(snapshot).toLowerCase();
    for (const item of expected.expectations.filter((entry) => entry.mustFind)) {
      assert.ok(
        text.includes(item.quote.toLowerCase()),
        `${documentId}: fixture no longer contains "${item.quote}"`,
      );
    }
  }
});
