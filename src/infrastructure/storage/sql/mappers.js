/** Helpers shared by every repository: Forge SQL returns JSON-normalised values. */

/** MySQL DATETIME carries no zone; everything we store is UTC. */
export function formatDbTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`Invalid date: ${value}`);
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function parseDbTimestamp(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;

  const text = String(value);
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(text);
  const isoish = text.includes('T') ? text : text.replace(' ', 'T');
  const date = new Date(hasZone ? text : `${isoish}Z`);
  if (Number.isNaN(date.getTime())) throw new TypeError(`Invalid timestamp: ${value}`);
  return date;
}

export function toInteger(value) {
  return value === null || value === undefined ? null : Number(value);
}

/**
 * A JSON array of strings in one TEXT column. Used for page labels, which are read as a set and
 * never queried by name; anything unparseable reads as empty rather than throwing on a read path.
 */
export function parseJsonStringArray(value) {
  if (value === null || value === undefined || value === '') return [];
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

export function serializeJsonStringArray(values) {
  if (!Array.isArray(values)) return null;
  return JSON.stringify(values.filter((entry) => typeof entry === 'string' && entry !== ''));
}

export { isDuplicateKeyError } from '../../../core/sql-error.js';
