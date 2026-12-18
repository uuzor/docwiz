/**
 * Offsets are the product. An annotation that points at the wrong characters is worse than no
 * annotation, so every quote is located against the real text before it is stored.
 */

/** Splits text into blocks that keep exact offsets into the original string. */
export function segmentText(text, { maxChars = 1600 } = {}) {
  if (typeof text !== 'string') throw new TypeError('segmentText needs a string');

  const blocks = [];

  for (const paragraph of splitParagraphs(text)) {
    if (paragraph.end - paragraph.start > maxChars) {
      blocks.push(...splitLong(text, paragraph, maxChars));
      continue;
    }

    const previous = blocks.at(-1);
    const adjacent = previous !== undefined && paragraph.start - previous.end <= 2;
    const fits = adjacent && paragraph.end - previous.start <= maxChars;

    if (fits) {
      previous.end = paragraph.end;
      previous.text = text.slice(previous.start, paragraph.end);
    } else {
      blocks.push({
        start: paragraph.start,
        end: paragraph.end,
        text: text.slice(paragraph.start, paragraph.end),
      });
    }
  }

  return blocks.map((block, index) => ({ id: `s${index + 1}`, ...block }));
}

function splitParagraphs(text) {
  const paragraphs = [];
  let start = 0;

  for (const match of text.matchAll(/\n\s*\n/g)) {
    const end = trimEnd(text, start, match.index);
    if (end > start) paragraphs.push({ start, end });
    start = match.index + match[0].length;
  }

  const end = trimEnd(text, start, text.length);
  if (end > start) paragraphs.push({ start, end });
  return paragraphs;
}

function splitLong(text, { start, end }, maxChars) {
  const windows = [];
  let cursor = start;

  while (cursor < end) {
    let stop = Math.min(cursor + maxChars, end);

    if (stop < end) {
      const boundary = text.lastIndexOf(' ', stop);
      if (boundary > cursor + maxChars / 2) stop = boundary;
    }

    windows.push({ start: cursor, end: stop, text: text.slice(cursor, stop) });
    cursor = stop;
  }

  return windows;
}

function trimEnd(text, start, end) {
  let stop = end;
  while (stop > start && /\s/.test(text[stop - 1])) stop -= 1;
  return stop;
}

/**
 * Finds a quote in the document. Models rewrite typography (curly apostrophes) and drift at the
 * tail of a long sentence, so matching tolerates both — but only ever returns a span that really
 * exists in the text, and refuses anything it cannot find. That refusal is the hallucination guard.
 */
export function locateQuote(text, quote, { from = 0 } = {}) {
  if (!quote || typeof quote !== 'string') return null;

  const exact = text.indexOf(quote, from);
  if (exact !== -1) return { start: exact, end: exact + quote.length };

  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;

  const whole = matchWords(text, words, from);
  if (whole) return whole;

  for (let take = words.length - 1; take >= MIN_PREFIX_WORDS; take -= 1) {
    const found = matchWords(text, words.slice(0, take), from);
    if (found) return { start: found.start, end: trimDanglingEnd(text, found.start, found.end) };
  }

  return null;
}

/** A short prefix would match half the document, so anchoring needs a real sentence. */
const MIN_PREFIX_WORDS = 8;

function matchWords(text, words, from) {
  const pattern = words.map(tokenPattern).join('\\s+');
  const match = new RegExp(pattern, 'i').exec(text.slice(from));
  if (!match) return null;

  return { start: from + match.index, end: from + match.index + match[0].length };
}

const TRAILING_FILLER = /\b(?:or|and|but|the|a|an|of|to|in|for|with|that|which|by|as|is|are)\s*$/i;

/** A prefix can stop on "…information, or"; end the excerpt on a real word instead. */
function trimDanglingEnd(text, start, end) {
  let stop = end;

  for (let guard = 0; guard < 3; guard += 1) {
    const candidate = text.slice(start, stop).replace(/[\s,;:]+$/, '');
    const trimmed = candidate.replace(TRAILING_FILLER, '').replace(/[\s,;:]+$/, '');
    if (trimmed.length === 0 || trimmed.length === candidate.length) break;
    stop = start + trimmed.length;
  }

  return stop > start ? stop : end;
}

/** Accepts either typographic form of the same character without changing what is stored. */
function tokenPattern(word) {
  return escapeRegExp(word)
    .replace(/['\u2018\u2019]/g, "['\u2018\u2019]")
    .replace(/["\u201c\u201d]/g, '["\u201c\u201d]')
    .replace(/-/g, '[-\u2013\u2014]');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
