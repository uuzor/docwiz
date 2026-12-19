import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { normalizeForEval } from '../src/core/evaluate.js';
import { storageToText } from '../src/infrastructure/confluence/fixture-source.js';
import { SAMPLE_LIBRARY_CORPUS_DIR, SAMPLE_LIBRARY_EXPECTED_DIR } from './fixtures/index.js';

/**
 * The labels are only worth publishing if they still describe the pages. A quote fragment that no
 * longer appears in the corpus silently turns into a permanent false negative, so it fails here
 * instead of quietly lowering the recall number.
 */
const load = async (dir) => {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.json'));
  return Promise.all(
    files.map(async (name) => ({ name, ...JSON.parse(await readFile(join(dir, name), 'utf8')) })),
  );
};

test('every labelled sample page has a corpus document and vice versa', async () => {
  const corpus = await load(SAMPLE_LIBRARY_CORPUS_DIR);
  const expected = await load(SAMPLE_LIBRARY_EXPECTED_DIR);

  assert.equal(corpus.length, 14, 'the sample library is fourteen pages');
  assert.deepEqual(
    expected.map((doc) => doc.documentId).sort(),
    corpus.map((doc) => doc.documentId).sort(),
  );
});

test('every labelled quote is present in the page text it was written from', async () => {
  const corpus = new Map((await load(SAMPLE_LIBRARY_CORPUS_DIR)).map((doc) => [doc.documentId, doc]));
  const expected = await load(SAMPLE_LIBRARY_EXPECTED_DIR);

  for (const doc of expected) {
    const text = normalizeForEval(storageToText(corpus.get(doc.documentId).bodyStorage));
    assert.ok(doc.expectations.length > 0, `${doc.name} has no labels`);
    for (const label of doc.expectations) {
      assert.ok(
        text.includes(normalizeForEval(label.quote)),
        `${doc.name}: label quote not found in the page text: ${JSON.stringify(label.quote)}`,
      );
    }
  }
});

test('attribution patterns are valid regular expressions', async () => {
  for (const doc of await load(SAMPLE_LIBRARY_EXPECTED_DIR)) {
    for (const check of doc.mustNotFind ?? []) {
      assert.ok(check.reason, `${doc.name}: a mustNotFind pattern needs a reason`);
      assert.doesNotThrow(() => new RegExp(check.pattern, 'i'), `${doc.name}: bad pattern ${check.pattern}`);
    }
  }
});
