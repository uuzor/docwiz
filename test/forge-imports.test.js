import assert from 'node:assert/strict';
import { test } from 'node:test';

/**
 * Every one of these shapes failed in production before it failed in a test, because the Forge
 * SDKs only resolve inside the runtime and nothing exercised them locally. The packages are
 * importable in Node, so their export shape can be pinned here cheaply.
 */
test('@forge/api exposes the client as its default export, with no named api', async () => {
  const module = await import('@forge/api');

  assert.equal(typeof module.default?.asUser, 'function', 'default export is the API client');
  assert.equal(module.api, undefined, 'there is no named api export; destructuring it yields undefined');
  assert.equal(typeof module.assumeTrustedRoute, 'function', 'requestConfluence needs a Route, not a string');
  assert.equal(typeof module.route, 'function');
  assert.equal(
    module.assumeTrustedRoute('/wiki/rest/api/content').value,
    '/wiki/rest/api/content',
    'the wrapper preserves the path it is given',
  );
});

test('@forge/sql exposes the client and the migration runner as named exports', async () => {
  const module = await import('@forge/sql');

  assert.equal(typeof module.sql?.prepare, 'function');
  assert.equal(typeof module.migrationRunner?.enqueue, 'function');
});

test('@forge/events exposes Queue as a named export', async () => {
  const module = await import('@forge/events');

  assert.equal(typeof module.Queue, 'function');
});
