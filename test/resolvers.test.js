import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/**
 * A resolver that fails to construct fails at module load, and the only place that shows up is
 * the browser: "resolver_out_namespaceObject is not a constructor" for the settings page, and
 * "Error loading the extension!" for the macro. Neither `forge lint` nor a unit test of the use
 * cases sees it, so these tests import the real modules and dispatch through them.
 */

const RESOLVERS = [
  {
    file: 'src/resolvers/confluence-macro.js',
    functions: ['getAnnotations', 'requestAnalysis', 'verifyAnnotation', 'createJiraIssue'],
  },
  {
    file: 'src/resolvers/confluence-global-settings.js',
    functions: ['getSettings', 'saveSettings', 'startIndex', 'startAnalysis', 'stopIndex', 'getProgress'],
  },
  {
    file: 'src/resolvers/confluence-dashboard.js',
    functions: ['getSpaces', 'getDashboard', 'startIndex', 'getFullQuote', 'verifyAnnotation', 'createJiraIssue'],
  },
];

for (const { file, functions } of RESOLVERS) {
  test(`${file.split('/').pop()} builds a callable handler`, async () => {
    const { handler } = await import(`../${file}`);

    assert.equal(typeof handler, 'function', 'Forge invokes the exported handler as a function');
  });

  test(`${file.split('/').pop()} defines every function the screen invokes`, async () => {
    const { handler } = await import(`../${file}`);

    for (const functionKey of functions) {
      // Calling it is the only positive proof the key is registered: the resolver's own error
      // for a missing key is the one thing we must not see. Whatever the handler does with an
      // empty payload — validate, query, refuse — is its business.
      try {
        await handler({ call: { functionKey, payload: {} }, context: {} });
      } catch (error) {
        assert.ok(
          !/no definition/i.test(String(error?.message)),
          `${functionKey} is not defined on the resolver`,
        );
      }
    }
  });

  test(`${file.split('/').pop()} never hand-constructs the default export`, () => {
    const source = readFileSync(file, 'utf8');

    // `import Resolver from '@forge/resolver'` bundles to a namespace object, so `new Resolver()`
    // throws at load. The named factory has no interop step.
    assert.ok(!/new Resolver\(/.test(source), 'construct Resolver through makeResolver instead');
    assert.ok(!/import Resolver from '@forge\/resolver'/.test(source), 'default import does not survive bundling');
    assert.ok(/import \{ makeResolver \} from '@forge\/resolver'/.test(source), 'use the named makeResolver export');
  });
}
