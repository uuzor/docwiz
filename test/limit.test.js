import assert from 'node:assert/strict';
import { test } from 'node:test';

import { limitClause } from '../src/infrastructure/storage/sql/limit.js';

const options = { fallback: 50, max: 500 };

test('a valid limit is inlined as an integer', () => {
  assert.equal(limitClause(20, options), 'LIMIT 20');
  assert.equal(limitClause('20', options), 'LIMIT 20');
});

test('a float is truncated, never emitted as a float', () => {
  assert.equal(limitClause(20.9, options), 'LIMIT 20');
});

test('a limit above the maximum is clamped', () => {
  assert.equal(limitClause(10_000, options), 'LIMIT 500');
});

test('a non-positive or unparseable limit falls back', () => {
  for (const value of [0, -5, 'abc', null, undefined, NaN, Infinity]) {
    assert.equal(limitClause(value, options), 'LIMIT 50', `${value} should fall back`);
  }
});

test('the clause is always a bare integer, so it cannot carry SQL', () => {
  assert.equal(limitClause('10; DROP TABLE documents', options), 'LIMIT 50');
});
