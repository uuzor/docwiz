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

export function isDuplicateKeyError(error) {
  return (
    error?.debug?.code === 'ER_DUP_ENTRY' ||
    error?.code === 'ER_DUP_ENTRY' ||
    /duplicate entry/i.test(error?.message ?? '')
  );
}
