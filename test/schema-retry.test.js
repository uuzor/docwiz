import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isSchemaGapError, withSchemaRetry } from '../src/infrastructure/storage/sql/schema-retry.js';

/** The shape Forge SQL actually throws: the MySQL detail is nested under context.debug. */
const unknownColumn = () =>
  Object.assign(new Error('Unknown SQL execution error'), {
    code: 'SQL_EXECUTION_ERROR',
    context: {
      debug: {
        code: 'ER_BAD_FIELD_ERROR',
        errno: 1054,
        sqlMessage: "Unknown column 'documents.labels' in 'field list'",
      },
    },
  });

test('an unknown column is a schema gap, and so is a missing table', () => {
  assert.equal(isSchemaGapError(unknownColumn()), true);
  assert.equal(
    isSchemaGapError({ code: 'SQL_EXECUTION_ERROR', context: { debug: { errno: 1146 } } }),
    true,
  );
  assert.equal(isSchemaGapError(new Error('permission denied')), false);
  assert.equal(isSchemaGapError(null), false);
});

test('a read that hits a schema gap runs the migration and answers on the retry', async () => {
  let migrations = 0;
  let attempts = 0;

  const result = await withSchemaRetry(
    async () => {
      attempts += 1;
      if (attempts === 1) throw unknownColumn();
      return 'dashboard';
    },
    { runMigrations: async () => { migrations += 1; } },
  );

  assert.equal(result, 'dashboard');
  assert.equal(attempts, 2);
  assert.equal(migrations, 1);
});

test('any other failure is surfaced, not retried behind a migration', async () => {
  let migrations = 0;
  let attempts = 0;

  await assert.rejects(
    withSchemaRetry(
      async () => {
        attempts += 1;
        throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' });
      },
      { runMigrations: async () => { migrations += 1; } },
    ),
    /timeout/,
  );

  assert.equal(attempts, 1);
  assert.equal(migrations, 0);
});

test('a migration that fails leaves the original failure visible', async () => {
  await assert.rejects(
    withSchemaRetry(
      async () => {
        throw unknownColumn();
      },
      { runMigrations: async () => { throw new Error('DDL denied'); } },
    ),
    /DDL denied/,
  );
});
