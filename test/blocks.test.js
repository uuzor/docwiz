import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildBlocks, fingerprint, normaliseForFingerprint } from '../src/core/blocks.js';

const PAGE = [
  'Payments Platform — Q1 Planning',
  'The migration must keep p99 latency under 120 ms.',
  'Budget for the migration is $60,000.',
  '',
  'Risk',
  'The vendor SLA credits are unclear.',
].join('\n');

test('every block points at the exact characters it claims', () => {
  const blocks = buildBlocks(PAGE);

  assert.equal(blocks.length, 5, 'the blank line holds no text and is not a block');
  for (const block of blocks) {
    assert.equal(PAGE.slice(block.start, block.end), block.text, `block ${block.id} offsets are wrong`);
    assert.equal(block.charCount, block.text.length);
  }
  assert.equal(blocks[0].text, 'Payments Platform — Q1 Planning');
  assert.equal(blocks.at(-1).text, 'The vendor SLA credits are unclear.');
});

test('a short label is a heading and a sentence is a paragraph', () => {
  const blocks = buildBlocks(PAGE);

  assert.deepEqual(
    blocks.map((block) => block.kind),
    ['heading', 'paragraph', 'paragraph', 'heading', 'paragraph'],
  );
});

test('a label ending in a colon is still a heading, and a question is not', () => {
  const blocks = buildBlocks('Requirements:\nIs the vendor approved?');

  assert.equal(blocks[0].kind, 'heading');
  assert.equal(blocks[1].kind, 'paragraph');
});

test('an over-long paragraph is split at a word boundary without losing a character', () => {
  const text = 'word '.repeat(400).trim();
  const blocks = buildBlocks(text, { maxChars: 100 });

  assert.ok(blocks.length > 1);
  for (const block of blocks) {
    assert.ok(block.charCount <= 100, `${block.charCount} characters exceeds the limit`);
    assert.equal(text.slice(block.start, block.end), block.text);
  }
  assert.equal(blocks.map((block) => block.text).join(' '), text, 'the split loses nothing');
});

test('the fingerprint ignores case and reflowed whitespace but not content', () => {
  assert.equal(fingerprint('The  Vendor\nSLA is unclear.'), fingerprint('the vendor sla is unclear.'));
  assert.notEqual(fingerprint('The vendor SLA is unclear.'), fingerprint('The vendor SLA is clear.'));
  assert.equal(normaliseForFingerprint('  A\n\nB  '), 'a b');
});

test('a page of whitespace produces no blocks', () => {
  assert.deepEqual(buildBlocks('   \n\n \t '), []);
});

test('block building refuses input that is not text', () => {
  assert.throws(() => buildBlocks(null), TypeError);
  assert.throws(() => buildBlocks('text', { maxChars: 0 }), TypeError);
});
