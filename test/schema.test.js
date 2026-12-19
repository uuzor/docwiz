import assert from 'node:assert/strict';
import { test } from 'node:test';

import parserPackage from 'node-sql-parser';

import { MIGRATIONS } from '../src/infrastructure/storage/sql/ddl.js';

const { Parser } = parserPackage;
const parser = new Parser();

const parsed = MIGRATIONS.map(([operationName, ddl]) => ({
  operationName,
  ddl,
  ast: parser.astify(ddl, { database: 'mysql' }),
}));

test('migration operations are ordered, unique and permanent-looking', () => {
  const names = MIGRATIONS.map(([name]) => name);
  assert.equal(new Set(names).size, names.length, 'duplicate operation name would never re-run');

  names.forEach((name, index) => {
    assert.match(name, /^v\d{3}_[a-z0-9_]+$/, `bad operation name: ${name}`);
    if (index > 0) {
      assert.ok(name > names[index - 1], `${name} is out of order`);
    }
  });
});

test('every DDL statement is a single parseable MySQL statement', () => {
  for (const { operationName, ddl, ast } of parsed) {
    // Later migrations alter a table the earlier ones created; anything else is a mistake.
    assert.ok(['create', 'alter'].includes(ast.type), `${operationName} is a ${ast.type}`);
    if (ast.type === 'create') assert.equal(ast.keyword, 'table', operationName);
    assert.ok(!ddl.includes(';'), `${operationName} must be one statement with no terminator`);
  }
});

test('schema obeys Forge SQL constraints (no foreign keys)', () => {
  for (const { operationName, ddl, ast } of parsed) {
    assert.doesNotMatch(ddl, /foreign\s+key/i, `${operationName} uses a foreign key`);
    assert.doesNotMatch(ddl, /\bon\s+delete\b/i, `${operationName} uses a cascade`);
    if (ast.type === 'create') assert.match(ddl, /PRIMARY\s+KEY/i, `${operationName} has no primary key`);
  }
});

test('no primary key column is nullable, which MySQL and TiDB reject outright', () => {
  for (const { operationName, ast } of parsed) {
    if (ast.type !== 'create') continue;
    const columns = new Map();
    const primaryKey = [];

    for (const definition of ast.create_definitions) {
      if (definition.resource === 'column') {
        columns.set(definition.column.column, definition.nullable);
      }
      if (definition.constraint_type === 'primary key') {
        primaryKey.push(...definition.definition.map((entry) => entry.column));
      }
    }

    for (const key of primaryKey) {
      assert.equal(
        columns.get(key)?.type,
        'not null',
        `${operationName}: primary key column ${key} must be declared NOT NULL (ER_PRIMARY_CANT_HAVE_NULL)`,
      );
    }
  }
});

test('all expected tables exist exactly once', () => {
  const tables = parsed.filter(({ ast }) => ast.type === 'create').map(({ ast }) => ast.table[0].table);
  assert.equal(new Set(tables).size, tables.length, 'a table is created twice');

  for (const table of [
    'app_config',
    'spaces',
    'team_resolutions',
    'documents',
    'document_versions',
    'annotations',
    'annotation_events',
    'annotation_evidence',
    'annotation_links',
    'subject_cache',
    'jobs',
    'llm_usage',
    'document_blocks',
    'document_links',
  ]) {
    assert.ok(tables.includes(table), `missing table: ${table}`);
  }
});

test('documents table carries the attachment seam', () => {
  const { ddl } = parsed.find(({ ast }) => ast.table[0].table === 'documents');
  for (const column of ['source_kind', 'container_id', 'file_name', 'mime_type', 'token_estimate']) {
    assert.match(ddl, new RegExp(`\\b${column}\\b`), `documents.${column} missing`);
  }
  assert.match(ddl, /PRIMARY\s+KEY\s*\(document_id\)/i);
});

test('annotations record how they are anchored and how authorship was obtained', () => {
  const { ddl } = parsed.find(({ ast }) => ast.table[0].table === 'annotations');
  assert.match(ddl, /\banchor_type\b/);
  assert.match(ddl, /\bauthor_source\b/);
  assert.match(ddl, /\bquote_hash\b/);
  assert.match(ddl, /priority_rank\s+TINYINT\s+NOT NULL/, 'severity needs a sortable rank');
  assert.match(ddl, /INDEX idx_annotations_document \(document_id, status, priority_rank\)/);
  assert.match(ddl, /INDEX idx_annotations_quote \(document_id, quote_hash\)/, 're-anchoring needs this index');
});

test('no table still keys on page_id', () => {
  for (const { operationName, ddl } of parsed) {
    assert.doesNotMatch(ddl, /\bpage_id\b/, `${operationName} still uses page_id`);
  }
});

test('config state needed by the install pipeline has a home', () => {
  const { ddl } = parsed.find(({ ast }) => ast.table[0].table === 'app_config');
  assert.match(ddl, /config_key/);
  assert.match(ddl, /config_value/);
});
