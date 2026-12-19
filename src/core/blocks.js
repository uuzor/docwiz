import { createHash } from 'node:crypto';

/**
 * The unit the corpus works in. A block is a paragraph-sized run of text with exact offsets into
 * the same string the analyzer reads, so a block and an annotation can point at the same
 * characters. Nothing here calls a model: indexing the whole space has to be free.
 *
 * Extracted text keeps one newline per paragraph and heading (see storage-text.js), and blank
 * lines only survive where the page had three or more of them. Splitting on newlines is therefore
 * the paragraph boundary, and `segmentText`'s blank-line rule is not reused here: on a real page it
 * returns one segment for the whole body.
 */

/** Above this a block is split at a word boundary, because a paragraph the model cannot read is noise. */
export const MAX_BLOCK_CHARS = 1200;

/** Short enough to be a label, and no sentence punctuation: a heading, not a paragraph. */
const HEADING_MAX_CHARS = 80;
const HEADING_MAX_WORDS = 10;

/**
 * @returns {Array<{id: string, ordinal: number, kind: 'heading'|'paragraph', start: number,
 *   end: number, text: string, charCount: number, fingerprint: string}>}
 */
export function buildBlocks(text, { maxChars = MAX_BLOCK_CHARS } = {}) {
  if (typeof text !== 'string') throw new TypeError('buildBlocks needs a string');
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new TypeError('buildBlocks needs a positive maxChars');

  const runs = [];
  for (const match of text.matchAll(/[^\n]+/g)) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;

    const start = match.index + (raw.length - raw.trimStart().length);
    const end = start + trimmed.length;
    if (end - start > maxChars) runs.push(...splitLong(text, start, end, maxChars));
    else runs.push({ start, end });
  }

  return runs.map((run, index) => {
    const blockText = text.slice(run.start, run.end);
    return {
      id: `b${index + 1}`,
      ordinal: index,
      kind: classify(blockText),
      start: run.start,
      end: run.end,
      text: blockText,
      charCount: blockText.length,
      fingerprint: fingerprint(blockText),
    };
  });
}

/**
 * Kind is inferred from the text, not from markup, because the extractor drops tags. That is
 * enough to tell a section label from a sentence and not enough to tell a list from a paragraph;
 * markup-aware kinds arrive with the shadow clone, which has the storage body.
 */
function classify(blockText) {
  const words = blockText.split(/\s+/).filter(Boolean);
  // A colon introduces what follows ("Requirements:"), so it marks a label rather than a sentence.
  const terminal = /[.!?;]$/.test(blockText);
  return !terminal && blockText.length <= HEADING_MAX_CHARS && words.length <= HEADING_MAX_WORDS
    ? 'heading'
    : 'paragraph';
}

/** Case and whitespace are not content: the same sentence reflowed is the same block. */
export function normaliseForFingerprint(text) {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function fingerprint(text) {
  return createHash('sha256').update(normaliseForFingerprint(text)).digest('hex');
}

function splitLong(text, start, end, maxChars) {
  const windows = [];
  let cursor = start;

  while (cursor < end) {
    const stop = Math.min(cursor + maxChars, end);
    if (stop >= end) {
      windows.push({ start: cursor, end });
      break;
    }

    const boundary = text.lastIndexOf(' ', stop);
    const cut = boundary > cursor ? boundary : stop;
    windows.push({ start: cursor, end: cut });
    cursor = cut;
    while (cursor < end && text[cursor] === ' ') cursor += 1;
  }

  return windows.filter((window) => window.end > window.start);
}
