import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GRAPH_INTROSPECTION, runGraphQuery } from '../src/infrastructure/graph/teamwork-graph.js';

test('the spike returns the raw body instead of parsing a shape it does not know yet', async () => {
  const seen = [];
  const request = async (query, variables) => {
    seen.push({ query, variables });
    return { ok: true, status: 200, body: '{"data":{"__schema":{}}}' };
  };

  const result = await runGraphQuery(GRAPH_INTROSPECTION, {}, { request });

  assert.deepEqual(result, { ok: true, status: 200, body: '{"data":{"__schema":{}}}' });
  assert.equal(seen.length, 1);
  assert.match(seen[0].query, /__schema/);
});

test('a GraphQL error body is passed through, not thrown', async () => {
  const request = async () => ({ ok: false, status: 400, body: '{"errors":[{"message":"bad query"}]}' });

  const result = await runGraphQuery(GRAPH_INTROSPECTION, {}, { request });

  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.match(result.body, /bad query/);
});

test('a transport failure becomes a result, because a spike that throws tells us nothing', async () => {
  const request = async () => {
    throw new Error('no user context');
  };

  const result = await runGraphQuery(GRAPH_INTROSPECTION, {}, { request });

  assert.equal(result.ok, false);
  assert.equal(result.status, 0);
  assert.match(result.body, /no user context/);
});

test('an empty query is a programming error', async () => {
  await assert.rejects(() => runGraphQuery('   '), { name: 'TypeError' });
});

test('the introspection query asks for field names and their arguments', () => {
  assert.match(GRAPH_INTROSPECTION, /queryType/);
  assert.match(GRAPH_INTROSPECTION, /fields/);
  assert.match(GRAPH_INTROSPECTION, /args/);
});
