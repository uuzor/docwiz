import { createHash } from 'node:crypto';

/**
 * A quote is identified by its normalised text, not its offsets, so an annotation can be
 * re-anchored after an edit that shifts every character. Whitespace and case are noise.
 */
export function normalizeQuote(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function hashQuote(text) {
  return createHash('sha256').update(normalizeQuote(text)).digest('hex');
}
