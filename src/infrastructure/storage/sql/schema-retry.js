import { isMissingTableError, sqlErrorCodes } from '../../../core/sql-error.js';
import { migrate } from './migrate.js';

/**
 * DDL runs on first use, not at deploy, so a new column reaches production before the ALTER does.
 * A read that names it fails with "Unknown column" until the analysis consumer, the page trigger or
 * the daily sweep applies the migration — up to a day of a dashboard that cannot load.
 *
 * Retrying once behind `migrate()` closes that window: the first reader after a deploy applies the
 * DDL and the retry answers the same request. Only a schema gap is retried, so a permission or
 * timeout failure is still surfaced rather than hidden behind a migration.
 */
const UNKNOWN_COLUMN = /unknown column|ER_BAD_FIELD_ERROR/i;

export function isSchemaGapError(error) {
  if (isMissingTableError(error)) return true;

  const { codes, errnos, text } = sqlErrorCodes(error);
  return codes.includes('ER_BAD_FIELD_ERROR') || errnos.includes(1054) || UNKNOWN_COLUMN.test(text);
}

export async function withSchemaRetry(run, { runMigrations = migrate } = {}) {
  try {
    return await run();
  } catch (error) {
    if (!isSchemaGapError(error)) throw error;

    await runMigrations();
    return run();
  }
}
