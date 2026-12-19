import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isDuplicateKeyError, isMissingTableError, sqlErrorCodes } from '../src/core/sql-error.js';

/** Copied from a production log: the MySQL detail is nested, the top level says nothing useful. */
function forgeError({ code, errno, sqlMessage }) {
  return Object.assign(new Error('Unknown SQL execution error'), {
    code: 'SQL_EXECUTION_ERROR',
    context: { debug: { code, errno, sqlMessage } },
  });
}

const duplicate = () =>
  forgeError({
    code: 'ER_DUP_ENTRY',
    errno: 1062,
    sqlMessage: "ERROR 1062 (23000): Duplicate entry '5341188' for key 'documents.PRIMARY'",
  });

const missingTable = () =>
  forgeError({
    code: 'ER_NO_SUCH_TABLE',
    errno: 1146,
    sqlMessage: "Table 'a102a3ea77ff40ce85c8be8020721df_forge_ff4a74cb4ab646dda23ad2c2ca.documents' doesn't exist",
  });

test('a Forge-wrapped duplicate key is recognised', () => {
  assert.equal(isDuplicateKeyError(duplicate()), true);
  assert.equal(isMissingTableError(duplicate()), false, 'a duplicate is not a missing table');
});

test('a Forge-wrapped missing table is recognised', () => {
  assert.equal(isMissingTableError(missingTable()), true);
  assert.equal(isDuplicateKeyError(missingTable()), false, 'a missing table is not a duplicate');
});

test('a plain driver error at the top level still works', () => {
  assert.equal(isDuplicateKeyError(Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })), true);
  assert.equal(isMissingTableError(Object.assign(new Error('gone'), { errno: 1146 })), true);
});

test('an unrelated failure is neither, so callers do not swallow it', () => {
  const deadlock = forgeError({ code: 'ER_LOCK_DEADLOCK', errno: 1213, sqlMessage: 'Deadlock found' });

  assert.equal(isDuplicateKeyError(deadlock), false);
  assert.equal(isMissingTableError(deadlock), false);
  assert.equal(isDuplicateKeyError(null), false);
  assert.equal(isMissingTableError(undefined), false);
});

test('the extractor reports the nested codes it found', () => {
  const details = sqlErrorCodes(duplicate());

  assert.deepEqual(details.codes, ['SQL_EXECUTION_ERROR', 'ER_DUP_ENTRY']);
  assert.deepEqual(details.errnos, [1062]);
  assert.match(details.text, /Duplicate entry/);
});
