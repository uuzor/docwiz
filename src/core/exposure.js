import { extractEntities } from './entities.js';

/**
 * What a finding costs and when it bites, read from its own quote. A finance reader decides in two
 * seconds from the money and the date, so both are pulled out deterministically at read time
 * rather than asked of the model: a regex that finds "$2.7 billion" is checkable, a model that
 * reports it is another claim to verify.
 *
 * Nothing here invents a date. A quarter with no year, or a duration ("30 days"), is not placed on
 * the calendar, because guessing the year would put an overdue badge on a healthy contract.
 */

const DAY_MS = 86_400_000;
const QUARTER_END = { 1: [3, 31], 2: [6, 30], 3: [9, 30], 4: [12, 31] };

/**
 * "unless written notice is given 30 days before the renewal date". The number is a notice period,
 * and the date that matters is 30 days before the renewal — the last day a cancellation works.
 * Only read when a duration and the word notice sit in the same sentence.
 */
const NOTICE_PATTERNS = [/\bnotice\b[^.]{0,80}?(\d{1,3})\s+days?/i, /(\d{1,3})\s+days?\b[^.]{0,80}?\bnotice\b/i];

/** "by", "due", "expires", "unless cancelled": the text asks for a date to be watched. */
const DEADLINE_WORDS = /\b(expir\w*|due|by|renew\w*|deadline|no later than|before|until|cancel\w*)\b/i;

export const EMPTY_EXPOSURE = Object.freeze({ money: null, due: null, deadline: false });

/**
 * @returns {{money: {text: string, amount: number, currency: string|null}|null,
 *   due: {text: string, iso: string, daysLeft: number, overdue: boolean}|null, deadline: boolean}}
 */
export function readExposure(text, { now = new Date(), category = null } = {}) {
  if (typeof text !== 'string' || text.trim() === '') return EMPTY_EXPOSURE;

  const entities = extractEntities(text);
  const money = largestAmount(entities);
  const deadline = category === 'deadline' || DEADLINE_WORDS.test(text);
  const due = nextDue(entities, now);
  const notice = due ? noticeBy(due, noticeDays(text), deadline) : null;

  return {
    money,
    due: due ? { ...due, overdue: deadline && due.daysLeft < 0, notice } : null,
    deadline,
  };
}

/** The biggest number in the quote: "subject to $166 million to $986 million" is a 986 exposure. */
function largestAmount(entities) {
  let best = null;
  for (const entity of entities) {
    if (entity.kind !== 'money') continue;
    const amount = entity.value?.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount)) continue;
    if (best === null || amount > best.amount) {
      best = { text: entity.text, amount, currency: entity.value?.currency ?? null };
    }
  }
  return best;
}

/**
 * The date a reader should watch: the soonest one still ahead of them, or — when every date in the
 * quote has passed — the most recent one, because "expired 40 days ago" is more useful than
 * "expired four years ago" when a page mentions several.
 */
function nextDue(entities, now) {
  const today = startOfDay(now);
  const candidates = [];
  for (const entity of entities) {
    if (entity.kind === 'date' && entity.value?.iso) {
      candidates.push({ text: entity.text, iso: entity.value.iso });
    }
    if (entity.kind === 'month' && Number.isInteger(entity.value?.year)) {
      const last = new Date(Date.UTC(entity.value.year, entity.value.month, 0)).getUTCDate();
      candidates.push({ text: entity.text, iso: isoDate(entity.value.year, entity.value.month, last) });
    }
    if (entity.kind === 'quarter' && Number.isInteger(entity.value?.year)) {
      const end = QUARTER_END[entity.value.quarter];
      if (end) candidates.push({ text: entity.text, iso: isoDate(entity.value.year, end[0], end[1]) });
    }
  }
  if (candidates.length === 0) return null;

  const placed = candidates
    .map((candidate) => ({ ...candidate, daysLeft: Math.round((Date.parse(`${candidate.iso}T00:00:00Z`) - today) / DAY_MS) }))
    .filter((candidate) => Number.isFinite(candidate.daysLeft));

  const ahead = placed.filter((candidate) => candidate.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft);
  if (ahead.length > 0) return ahead[0];

  return placed.sort((a, b) => b.daysLeft - a.daysLeft)[0] ?? null;
}

function noticeDays(text) {
  for (const pattern of NOTICE_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const days = Number(match[1]);
    if (Number.isInteger(days) && days > 0 && days <= 365) return days;
  }
  return null;
}

/** The last day notice works, counted back from the date the quote names. */
function noticeBy(due, days, deadline) {
  if (!days) return null;
  const end = Date.parse(`${due.iso}T00:00:00Z`);
  if (!Number.isFinite(end)) return null;
  const iso = new Date(end - days * DAY_MS).toISOString().slice(0, 10);
  const daysLeft = due.daysLeft - days;
  return { days, iso, daysLeft, overdue: deadline && daysLeft < 0 };
}

function startOfDay(now) {
  const instant = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  return Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate());
}

function isoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
