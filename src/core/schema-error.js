/**
 * Kept as its own module because the read path names the situation it handles: "the schema is not
 * there yet" is not the same decision as "the write lost a race". Both share one extractor.
 */
export { isMissingTableError as isSchemaMissingError } from './sql-error.js';
