import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = new URL('../src/', import.meta.url).pathname;

async function filesUnder(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(path)));
    else if (entry.name.endsWith('.js')) files.push(path);
  }
  return files;
}

test('core and ports stay free of Forge imports', async () => {
  for (const layer of ['core', 'ports']) {
    for (const file of await filesUnder(join(ROOT, layer))) {
      const source = await readFile(file, 'utf8');
      const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const forgeImports = imports.filter((specifier) => specifier.startsWith('@forge/'));
      assert.deepEqual(forgeImports, [], `${file} imports ${forgeImports.join(', ')}`);
    }
  }
});

test('manifest handler paths resolve to files under src/', async () => {
  const manifest = await readFile(new URL('../manifest.yml', import.meta.url), 'utf8');
  const handlers = [...manifest.matchAll(/handler:\s*(\S+)/g)].map((m) => m[1]);

  assert.ok(handlers.length > 0, 'no handlers found in manifest');
  for (const handler of handlers) {
    const file = handler.replace(/\.handler$/, '.js');
    const source = await readFile(join(ROOT, file), 'utf8').catch(() => null);
    assert.ok(source, `manifest handler ${handler} has no file at src/${file}`);
    assert.match(source, /export[^\n]*\bhandler\b/, `${file} exports no handler`);
  }
});

// Teamwork Graph scopes fail silently when missing: the API answers 200 with empty data, which
// looks like "this user has no teams" rather than "the app may not ask". A manifest regression
// would therefore be invisible in the UI, so it is asserted here instead.
test('the manifest does not request Teamwork Graph scopes before owner resolution ships', async () => {
  const manifest = await readFile(new URL('../manifest.yml', import.meta.url), 'utf8');

  for (const scope of ['read:graph:user:atlassian', 'read:graph:team:atlassian']) {
    assert.doesNotMatch(manifest, new RegExp(`-\\s*${scope}\\b`), `unused scope ${scope} should not be requested`);
  }
});

test('the manifest requests Jira write access for the explicit handoff only', async () => {
  const manifest = await readFile(new URL('../manifest.yml', import.meta.url), 'utf8');

  assert.match(manifest, /-\s*write:jira-work\b/);
  assert.doesNotMatch(manifest, /-\s*read:jira-work\b/, 'no project picker means no Jira read scope yet');
});
