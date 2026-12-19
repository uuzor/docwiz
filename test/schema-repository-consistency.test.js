import assert from 'node:assert/strict';
import { test } from 'node:test';

import parserPackage from 'node-sql-parser';

import { MIGRATIONS } from '../src/infrastructure/storage/sql/ddl.js';
import * as annotations from '../src/infrastructure/storage/sql/repositories/annotation-repository.js';
import * as configs from '../src/infrastructure/storage/sql/repositories/config-repository.js';
import * as corpus from '../src/infrastructure/storage/sql/repositories/corpus-repository.js';
import * as documents from '../src/infrastructure/storage/sql/repositories/document-repository.js';
import * as jobs from '../src/infrastructure/storage/sql/repositories/job-repository.js';
import * as spaces from '../src/infrastructure/storage/sql/repositories/space-repository.js';

const { Parser } = parserPackage;
const parser = new Parser();

const parse = (query) => parser.astify(query, { database: 'mysql' });
const single = (query) => {
  const ast = parse(query);
  return Array.isArray(ast) ? ast[0] : ast;
};

function tableOf(ast) {
  return ast.table?.[0]?.table ?? ast.from?.[0]?.table ?? null;
}

/** Column references as {table, column}; `table` is null when the statement leaves it implicit. */
function columnsIn(node) {
  const found = [];
  const visit = (current) => {
    if (!current || typeof current !== 'object') return;
    if (Array.isArray(current)) return current.forEach(visit);
    if (current.type === 'column_ref' && current.column && current.column !== '*') {
      found.push({ table: current.table ?? null, column: current.column });
    }
    Object.values(current).forEach(visit);
  };
  visit(node);
  return found;
}

/** table -> { columns, primaryKey } read from the DDL that will actually run. */
function schemaFromMigrations() {
  const schema = new Map();

  for (const [operationName, ddl] of MIGRATIONS) {
    const ast = single(ddl);

    // A later migration can add columns to a table an earlier one created. The derived schema has
    // to apply those too, or a repository writing a new column would look like it writes nothing.
    if (ast.type === 'alter') {
      const entry = schema.get(tableOf(ast));
      assert.ok(entry, `${operationName} alters unknown table ${tableOf(ast)}`);
      for (const definition of ast.expr ?? []) {
        if (definition.resource === 'column' && definition.action === 'add') {
          entry.columns.add(definition.column.column);
        }
      }
      continue;
    }

    const columns = new Set();
    const primaryKey = [];

    for (const definition of ast.create_definitions) {
      if (definition.resource === 'column') columns.add(definition.column.column);
      if (definition.constraint_type === 'primary key') {
        primaryKey.push(...definition.definition.map((entry) => entry.column));
      }
    }

    schema.set(tableOf(ast), { columns, primaryKey });
  }

  return schema;
}

const schema = schemaFromMigrations();

const statements = [
  ...Object.entries(documents).map(([name, query]) => [`documents.${name}`, query]),
  ...Object.entries(annotations).map(([name, query]) => [`annotations.${name}`, query]),
  ...Object.entries(jobs).map(([name, query]) => [`jobs.${name}`, query]),
  ...Object.entries(configs).map(([name, query]) => [`app_config.${name}`, query]),
  ...Object.entries(corpus).map(([name, query]) => [`corpus.${name}`, query]),
  ...Object.entries(spaces).map(([name, query]) => [`spaces.${name}`, query]),
].filter(([, query]) => typeof query === 'string' && /^(INSERT|UPDATE|SELECT)/i.test(query));

test('repository statements exist to be checked', () => {
  assert.ok(statements.length >= 8, `only found ${statements.length} SQL statements`);
});

test('every repository statement targets a table the migrations create', () => {
  for (const [name, query] of statements) {
    const table = tableOf(single(query));
    assert.ok(table, `${name} references no table`);
    assert.ok(schema.has(table), `${name} targets unknown table "${table}"`);
  }
});

test('every column a repository statement touches exists in the DDL', () => {
  for (const [name, query] of statements) {
    const ast = single(query);
    const known = schema.get(tableOf(ast))?.columns ?? new Set();

    const aliases = new Set((ast.columns ?? []).map((entry) => entry.as).filter(Boolean));

    for (const { table, column } of columnsIn(ast)) {
      if (!table && aliases.has(column)) continue;
      const owner = table ?? tableOf(ast);
      const defined = table ? (schema.get(owner)?.columns ?? new Set()) : known;
      assert.ok(defined.has(column), `${name} uses ${owner}.${column}, which the DDL does not define`);
    }
  }
});

test('INSERT column and value counts agree', () => {
  for (const [name, query] of statements) {
    if (!query.startsWith('INSERT')) continue;
    const ast = single(query);
    assert.equal(
      ast.values.values[0].value.length,
      ast.columns.length,
      `${name} binds a different number of values than columns`,
    );
  }
});

test('the upsert UPDATE writes every column except the primary key', () => {
  const ast = single(documents.UPDATE_DOCUMENT);
  const { columns, primaryKey } = schema.get('documents');

  const written = ast.set.map((entry) => entry.column).sort();
  const expected = [...columns].filter((column) => !primaryKey.includes(column)).sort();

  assert.deepEqual(written, expected, 'a partial row would leave stale fields after a retry');
});

test('no UPDATE computes from a column, so a retry after QUERY_TIMED_OUT cannot double-apply', () => {
  for (const [name, query] of statements) {
    if (!query.startsWith('UPDATE')) continue;

    for (const entry of single(query).set) {
      assert.ok(
        !['column_ref', 'binary_expr'].includes(entry.value.type),
        `${name} assigns a computed value to ${entry.column}; timed-out writes may still commit`,
      );
    }
  }
});

test('UPDATE statements filter on the primary key', () => {
  for (const [name, query] of statements) {
    if (!query.startsWith('UPDATE')) continue;
    const ast = single(query);
    const { primaryKey } = schema.get(tableOf(ast));
    const filtered = columnsIn(ast.where).map((ref) => ref.column);

    assert.ok(
      primaryKey.some((key) => filtered.includes(key)),
      `${name} does not filter on ${tableOf(ast)}'s primary key`,
    );
  }
});

test('SELECT statements are bounded by a LIMIT or keyed by the primary key', () => {
  for (const [name, query] of statements) {
    if (!query.startsWith('SELECT')) continue;
    const ast = single(query);
    if (ast.limit) continue;

    const { primaryKey } = schema.get(tableOf(ast));
    const filtered = columnsIn(ast.where).map((ref) => ref.column);
    const aggregated = ast.columns.every((column) => column.expr?.type === 'aggr_func');
    const grouped = Boolean(ast.groupby);

    assert.ok(
      primaryKey.some((key) => filtered.includes(key)) || aggregated || grouped,
      `${name} can return an unbounded result set`,
    );
  }
});
