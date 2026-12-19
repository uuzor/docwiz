import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkCanRead, createCanReadDocument } from '../src/infrastructure/authorization/confluence-authorization.js';

function fakeAuthorize({ allowed = true, throwOn = null } = {}) {
  const checked = [];
  return {
    checked,
    authorize: () => ({
      onConfluenceContent: (id) => ({
        canRead: async () => {
          checked.push(id);
          if (throwOn === id) throw new Error('permission API unavailable');
          return allowed;
        },
      }),
    }),
  };
}

test('checkCanRead asks the Authorize API for the current user on that content id', async () => {
  const fake = fakeAuthorize({ allowed: true });

  const allowed = await checkCanRead('4063482', { authorize: fake.authorize });

  assert.equal(allowed, true);
  assert.deepEqual(fake.checked, ['4063482']);
});

test('checkCanRead denies when the API says the user cannot read the page', async () => {
  const fake = fakeAuthorize({ allowed: false });

  assert.equal(await checkCanRead('4063482', { authorize: fake.authorize }), false);
});

test('checkCanRead fails closed when both checks fail or no content id is given', async () => {
  const failing = fakeAuthorize({ allowed: true, throwOn: '4063482' });
  const noRuntime = async () => {
    throw new Error('no Forge runtime');
  };

  assert.equal(await checkCanRead('4063482', { authorize: failing.authorize, probe: noRuntime }), false);
  assert.equal(await checkCanRead('', { authorize: failing.authorize, probe: noRuntime }), false);
  assert.equal(await checkCanRead(null, { authorize: failing.authorize, probe: noRuntime }), false);
});

// The Authorize API answers "Authentication Required" in this app, so every finding was being
// dropped as unreadable. A thrown error must fall through to asking Confluence as the reader.
test('a throwing Authorize API falls back to asking Confluence as the reader', async () => {
  const failing = fakeAuthorize({ allowed: true, throwOn: '4063482' });
  const probed = [];
  const probe = async (id) => {
    probed.push(id);
    return true;
  };

  assert.equal(await checkCanRead('4063482', { authorize: failing.authorize, probe }), true);
  assert.deepEqual(probed, ['4063482']);
});

test('the fallback still denies a page the reader cannot open', async () => {
  const failing = fakeAuthorize({ allowed: true, throwOn: '4063482' });

  assert.equal(await checkCanRead('4063482', { authorize: failing.authorize, probe: async () => false }), false);
});

test('an authoritative "no" from the Authorize API is not second-guessed by the probe', async () => {
  const denied = fakeAuthorize({ allowed: false });
  const probed = [];
  const probe = async (id) => {
    probed.push(id);
    return true;
  };

  assert.equal(await checkCanRead('4063482', { authorize: denied.authorize, probe }), false);
  assert.deepEqual(probed, []);
});

test('a per-invocation checker memoises a document and stops retrying a broken Authorize API', async () => {
  let authorizeCalls = 0;
  const probed = [];
  const canRead = createCanReadDocument({
    authorize: () => {
      authorizeCalls += 1;
      throw new Error('Authentication Required');
    },
    probe: async (id) => {
      probed.push(id);
      return id !== 'hidden';
    },
  });

  assert.equal(await canRead('visible'), true);
  assert.equal(await canRead('visible'), true, 'the second lookup is memoised');
  assert.equal(await canRead('hidden'), false);
  assert.deepEqual(probed, ['visible', 'hidden']);
  assert.equal(authorizeCalls, 1, 'once authorize() fails in this invocation, later checks use the probe');

  const fresh = createCanReadDocument({
    authorize: fakeAuthorize({ allowed: false }).authorize,
    probe: async () => true,
  });
  assert.equal(await fresh('denied'), false, 'an authoritative false is still not second-guessed');
});
