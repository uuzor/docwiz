/**
 * Forge SQL never surfaces the MySQL error at the top level. A failed statement arrives as:
 *
 *   { code: 'SQL_EXECUTION_ERROR',
 *     message: 'Unknown SQL execution error',
 *     context: { debug: { code: 'ER_NO_SUCH_TABLE', errno: 1146, sqlMessage: "Table '…' doesn't exist" } } }
 *
 * so any predicate that only reads `error.code` silently answers "not that kind of error", and the
 * caller takes the wrong branch. Everything that needs to classify a SQL failure goes through here.
 */
const MISSING_TABLE_TEXT = /table .{0,300}doesn'?t exist|no such table/i;
const DUPLICATE_TEXT = /duplicate entry/i;

function candidates(error) {
  return [error, error?.context?.debug, error?.debug, error?.cause, error?.originalError].filter(
    (candidate) => candidate && typeof candidate === 'object',
  );
}

export function sqlErrorCodes(error) {
  const all = candidates(error);
  return {
    codes: all.map((candidate) => candidate.code).filter((code) => typeof code === 'string'),
    errnos: all.map((candidate) => candidate.errno).filter((errno) => typeof errno === 'number'),
    text: all.map((candidate) => candidate.sqlMessage ?? candidate.message ?? '').join(' | '),
  };
}

/** A missing table is a normal state on a fresh installation: DDL runs on first use, not install. */
export function isMissingTableError(error) {
  if (!error) return false;
  const { codes, errnos, text } = sqlErrorCodes(error);
  return codes.includes('ER_NO_SUCH_TABLE') || errnos.includes(1146) || MISSING_TABLE_TEXT.test(text);
}

/** Duplicate key is how an upsert and a job claim detect that someone else won the race. */
export function isDuplicateKeyError(error) {
  if (!error) return false;
  const { codes, errnos, text } = sqlErrorCodes(error);
  return codes.includes('ER_DUP_ENTRY') || errnos.includes(1062) || DUPLICATE_TEXT.test(text);
}
