const NAMED = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  bull: '\u2022',
  lsquo: '\u2018',
  rsquo: '\u2019',
  sbquo: '\u201a',
  ldquo: '\u201c',
  rdquo: '\u201d',
  bdquo: '\u201e',
  dagger: '\u2020',
  Dagger: '\u2021',
  permil: '\u2030',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  deg: '\u00b0',
  plusmn: '\u00b1',
  times: '\u00d7',
  divide: '\u00f7',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  sup1: '\u00b9',
  sup2: '\u00b2',
  sup3: '\u00b3',
  micro: '\u00b5',
  para: '\u00b6',
  sect: '\u00a7',
  laquo: '\u00ab',
  raquo: '\u00bb',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  not: '\u00ac',
  shy: '',
  zwnj: '',
  zwj: '',
};

const ENTITY = /&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g;

/**
 * One entity per match, in a single pass, so `&amp;lt;` reads as the escaped text the author typed
 * instead of being decoded twice. An unknown name is left alone: showing `&foo;` is honest about
 * not knowing it, and inventing a character would be editing the document.
 */
function decodeEntity(match, body) {
  if (body[0] === '#') {
    const hex = body[1] === 'x' || body[1] === 'X';
    const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
    try {
      return String.fromCodePoint(code);
    } catch {
      return match;
    }
  }
  return Object.hasOwn(NAMED, body) ? NAMED[body] : match;
}

/**
 * Storage-format XHTML to plain text, preserving sentence boundaries. Offsets are produced later
 * by the span layer against this exact string, so changing this function changes every stored
 * span — treat it as part of the data format, not as a formatting helper.
 *
 * Confluence serialises typographic characters as named entities, so a page written in the editor
 * arrives with `&rsquo;` where the author typed an apostrophe. Decoding only the XML five left those
 * in the extracted text, where they reached the model and the stored quotes as literal `&rsquo;`:
 * the document was read through a wire format instead of as prose.
 */
export function storageToText(html) {
  return html
    .replace(/<\/(p|h[1-6]|li|tr|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(ENTITY, decodeEntity)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
