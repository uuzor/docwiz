import assert from 'node:assert/strict';
import { test } from 'node:test';

import { migrationRunner } from '@forge/sql';

import { MIGRATIONS } from '../src/infrastructure/storage/sql/ddl.js';

/**
 * Guards the import shape, not the dependency's behaviour. The default export of @forge/sql is
 * the SQL client, which has no `enqueue`; using it type-checks nothing at runtime and fails only
 * when a real install runs the migration, which is the worst possible moment to find out.
 */
test('migrate uses the runner, which is a named export', () => {
  assert.equal(typeof migrationRunner.enqueue, 'function', 'the default export is the SQL client');
  assert.equal(typeof migrationRunner.run, 'function');
  assert.equal(typeof migrationRunner.getEnqueued, 'function');
});

test('migration names are unique, because the runner dedupes by name', () => {
  const names = MIGRATIONS.map(([operationName]) => operationName);
  assert.equal(new Set(names).size, names.length);
});

test('every migration has a name and a statement', () => {
  for (const [operationName, ddl] of MIGRATIONS) {
    assert.equal(typeof operationName, 'string');
    assert.ok(operationName.length > 0);
    // Forge records each operation name and runs it once, so a later ALTER is safe and is the
    // only way to add a column to a table that already exists on a live installation.
    assert.match(ddl, /^(CREATE TABLE IF NOT EXISTS|ALTER TABLE) \w+/);
  }
});
