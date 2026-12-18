/**
 * A missing table is a normal state on a fresh installation: DDL runs on first use, not at
 * install. Callers use this to tell "the schema is not there yet" apart from a real failure,
 * which must never be hidden behind an empty result.
 */
export function isSchemaMissingError(error) {
  return error?.code === 'ER_NO_SUCH_TABLE' || /table .*doesn'?t exist|no such table/i.test(error?.message ?? '');
}
