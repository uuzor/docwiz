/**
 * Deterministic entity extraction, so the corpus knows what a document is about without a model.
 * Offsets are relative to the block text that was scanned.
 *
 * What is deliberately absent: people. A regex that guesses a name from "Tomas to own the fix"
 * would put an invented attribution into the corpus, and attribution from metadata is the whole
 * product. People come from page history (authors) and the Teamwork Graph (owners), never from a
 * pattern match.
 */

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const MONTH_INDEX = Object.fromEntries(MONTHS.map((name, index) => [name, index + 1]));

const PATTERNS = [
  {
    kind: 'money',
    // "billion" is spelled out in filings far more often than "bn", so the words are part of the
    // pattern; without them "$2.7 billion" was recorded as 2.7.
    pattern: /(?:[$£€]\s?)(\d[\d,]*(?:\.\d+)?)\s?(trillion|billion|million|thousand|bn|mn|k|m|b)?\b/gi,
    value: (match) => ({
      currency: { $: 'USD', '£': 'GBP', '€': 'EUR' }[match[0].trim()[0]] ?? null,
      amount: scale(Number(match[1].replace(/,/g, '')), match[2]),
    }),
  },
  {
    kind: 'percent',
    pattern: /\b(\d+(?:\.\d+)?)\s?%/g,
    value: (match) => ({ amount: Number(match[1]) }),
  },
  {
    kind: 'date',
    pattern: /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/gi,
    value: (match) => ({ iso: isoDate(Number(match[3]), MONTH_INDEX[match[2].toLowerCase()], Number(match[1])) }),
  },
  {
    kind: 'date',
    pattern: /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/gi,
    value: (match) => ({ iso: isoDate(Number(match[3]), MONTH_INDEX[match[1].toLowerCase()], Number(match[2])) }),
  },
  {
    kind: 'date',
    pattern: /\b(\d{4})-(\d{2})-(\d{2})\b/g,
    value: (match) => ({ iso: isoDate(Number(match[1]), Number(match[2]), Number(match[3])) }),
  },
  {
    // "in April 2024", "expires March 2027": filings name a month far more often than a day.
    kind: 'month',
    pattern: /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/gi,
    value: (match) => ({ year: Number(match[2]), month: MONTH_INDEX[match[1].toLowerCase()] }),
  },
  {
    kind: 'quarter',
    pattern: /\bQ([1-4])\s*(\d{4})?\b/g,
    value: (match) => ({ quarter: Number(match[1]), year: match[2] ? Number(match[2]) : null }),
  },
  {
    kind: 'duration',
    pattern: /\b(\d+)\s+(working\s+)?(days?|weeks?|months?|years?|hours?|minutes?)\b/gi,
    value: (match) => ({
      amount: Number(match[1]),
      unit: match[3].toLowerCase().replace(/s$/, ''),
      working: Boolean(match[2]),
    }),
  },
];

/** @returns {Array<{kind: string, text: string, start: number, end: number, value: object}>} */
export function extractEntities(text) {
  if (typeof text !== 'string') throw new TypeError('extractEntities needs a string');

  const found = [];
  for (const { kind, pattern, value } of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      found.push({ kind, text: match[0], start, end: start + match[0].length, value: value(match) });
    }
  }

  // One entity per span: "12 January 2027" also matches the bare-date pattern in some orderings,
  // and a duplicate offset is a duplicate fact.
  const seen = new Set();
  const unique = found
    .sort((left, right) => left.start - right.start || right.end - left.end)
    .filter((entity) => {
      const key = `${entity.start}:${entity.end}:${entity.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  // A month inside a full date is the same fact at lower precision, not a second one.
  const dates = unique.filter((entity) => entity.kind === 'date');
  return unique.filter(
    (entity) =>
      entity.kind !== 'month' ||
      !dates.some((date) => entity.start >= date.start && entity.end <= date.end),
  );
}

export function summariseEntities(entities) {
  const counts = {};
  for (const entity of entities) counts[entity.kind] = (counts[entity.kind] ?? 0) + 1;
  return counts;
}

const SCALE = {
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  mn: 1_000_000,
  million: 1_000_000,
  b: 1_000_000_000,
  bn: 1_000_000_000,
  billion: 1_000_000_000,
  trillion: 1_000_000_000_000,
};

function scale(amount, suffix) {
  const factor = SCALE[(suffix ?? '').toLowerCase()];
  return factor ? amount * factor : amount;
}

function isoDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
