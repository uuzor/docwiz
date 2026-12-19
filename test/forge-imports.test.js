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

test('every named import from @forge/react is something the package exports', async () => {
  const { readdir, readFile } = await import('node:fs/promises');

  // The package cannot be imported outside the runtime (its bridge throws at load), so the export
  // surface is read from the typings. @atlaskit/css v1 is not a substitute: it dropped `xcss`, and
  // its css/cssMap throw without the Compiled build step — importing it there killed the macro.
  const root = new URL('../node_modules/@forge/react/out/', import.meta.url);
  const declarations = [];

  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir);
      if (entry.isDirectory()) await walk(child);
      else if (entry.name.endsWith('.d.ts')) declarations.push(await readFile(child, 'utf8'));
    }
  };
  await walk(root);

  const exported = new Set();
  for (const text of declarations) {
    for (const match of text.matchAll(/export (?:declare )?(?:const|function|class) (\w+)/g)) exported.add(match[1]);
    for (const match of text.matchAll(/export \{([^}]+)\}/g)) {
      for (const entry of match[1].split(',')) {
        const name = entry.replace(/\btype\b/, '').trim().split(/\s+as\s+/).pop();
        if (name) exported.add(name);
      }
    }
  }
  assert.ok(exported.has('xcss'), 'xcss must be exported by @forge/react');

  // Recursive, so a component extracted into a subdirectory is still checked. The dashboard was
  // split into `dashboard/`; a non-recursive scan would have stopped covering most of its UI.
  const dir = new URL('../src/frontend/main-ui-kit/', import.meta.url);
  for (const name of await readdir(dir, { recursive: true })) {
    if (!String(name).endsWith('.jsx')) continue;
    const source = await readFile(new URL(name, dir), 'utf8');
    assert.ok(!source.includes("from '@atlaskit/css'"), `${name} must not import from @atlaskit/css`);

    for (const match of source.matchAll(/import\s+(\w+)?,?\s*\{([^}]+)\}\s*from '@forge\/react'/g)) {
      for (const entry of match[2].split(',')) {
        const imported = entry.trim();
        if (!imported) continue;
        assert.ok(exported.has(imported), `${name} imports ${imported}, which @forge/react does not export`);
      }
    }
  }
});

/**
 * `xcss` is called at module load, so a bad import is not a broken style — it is a dead screen.
 * One call site keeps that failure in one file, and this pins it there.
 */
test('xcss is imported and called in exactly one module', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const dir = new URL('../src/frontend/main-ui-kit/', import.meta.url);
  const callers = [];

  for (const name of await readdir(dir, { recursive: true })) {
    if (!String(name).endsWith('.jsx') && !String(name).endsWith('.js')) continue;
    const source = await readFile(new URL(name, dir), 'utf8');
    if (!/\bxcss\s*\(/.test(source)) continue;
    callers.push(String(name));
    assert.match(
      source,
      /import \{[^}]*\bxcss\b[^}]*\} from '@forge\/react'/,
      `${name} calls xcss() and must import it from @forge/react`,
    );
  }

  assert.deepEqual(callers, ['styles.js'], 'xcss() belongs in styles.js so one file owns the risk');
});
