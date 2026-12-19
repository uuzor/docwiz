import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

/**
 * UI Kit 2 rejects props a component does not declare, and it does so by throwing during the
 * first render. That throw happens before the app signals ready to the host, so the visible
 * symptom is an iframe that spins forever with no message anywhere: no resolver call, no error
 * in the function logs, nothing. These tests read the JSX against the prop lists generated into
 * `@atlaskit/forge-react-types`, which is the same list the runtime enforces.
 *
 * Every component imported from `@forge/react` that has a generated prop list is checked, not a
 * hand-picked subset — a hard-coded subset previously let `Heading level="h3"` (the real prop is
 * `as`) slip through to the macro.
 */

const UI_ROOT = 'src/frontend/main-ui-kit';

/**
 * Every JSX file under the UI root, entries and extracted components alike. A hand-written list
 * stops covering a screen the moment it is split into files — which is exactly when a prop typo
 * is easiest to make.
 */
const SCREENS = readdirSync(UI_ROOT, { recursive: true })
  .map((entry) => String(entry))
  .filter((entry) => entry.endsWith('.jsx'))
  .map((entry) => join(UI_ROOT, entry))
  .sort();

const TYPES = 'node_modules/@atlaskit/forge-react-types/dist/types/components/__generated__';

const FORBIDDEN = {
  Lozenge: { text: 'the label is children, not a `text` prop' },
  Textfield: { label: 'UI Kit 2 has no `label`; use a Text caption and a placeholder' },
  Button: { isLoading: 'use isDisabled and change the label, or LoadingButton' },
};

/**
 * Prop names a component declares. Components that extend a platform type use `Pick<...>`; Box,
 * Text and the layout primitives declare their props inline in the type body. Both forms count.
 */
function declaredProps(component) {
  const path = join(TYPES, `${component}Props.codegen.d.ts`);
  assert.ok(existsSync(path), `${component} has no generated prop list`);
  const source = readFileSync(path, 'utf8');
  const picked = [];
  for (let index = source.indexOf('Pick<'); index !== -1; index = source.indexOf('Pick<', index + 5)) {
    let depth = 0;
    let i = index + 5;
    for (; i < source.length; i += 1) {
      if (source[i] === '<') depth += 1;
      else if (source[i] === '>') {
        if (depth === 0) break;
        depth -= 1;
      }
    }
    picked.push(...[...source.slice(index, i).matchAll(/'([^']+)'/g)].map((match) => match[1]));
  }

  const names = new Set([
    ...picked,
    ...[...source.matchAll(/^\s{4}([a-zA-Z][\w]*)\??:/gm)].map((match) => match[1]),
  ]);

  assert.ok(names.size > 0, `${component} has no readable prop list`);
  return names;
}

/** The attribute text of every `<Name ...>` in a file, tolerating `=>` inside props. */
function tags(source, name) {
  const found = [];
  const opener = new RegExp(`<${name}\\b`, 'g');
  let match;
  while ((match = opener.exec(source))) {
    let depth = 0;
    let i = match.index + match[0].length;
    for (; i < source.length; i += 1) {
      const char = source[i];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0 && source[i - 1] !== '=') break;
    }
    found.push(source.slice(match.index + match[0].length, i));
  }
  return found;
}

const REACT_PROPS = new Set(['key', 'ref']);

/** Props written at the top level of a tag; JSX nested in a `{...}` expression is not ours. */
function usedProps(attributes) {
  let depth = 0;
  let flat = '';
  for (const char of attributes) {
    if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    else flat += depth === 0 ? char : ' ';
  }

  return new Set(
    [...flat.matchAll(/(?:^|\s)([a-zA-Z][\w-]*)=/g)]
      .map((match) => match[1])
      .filter((prop) => !REACT_PROPS.has(prop)),
  );
}

/**
 * Named imports from `@forge/react`, across every such import in the file. Entry files import
 * ForgeReconciler alongside components; extracted components import only components.
 */
function importedComponents(source) {
  const found = [];
  // `[^;]*` keeps the match inside one statement: a lazy `[\s\S]*` would run from the React
  // import down to the Forge one and report React's hooks as Forge imports.
  for (const match of source.matchAll(/import\s+([^;]*?)\s+from\s+'([^']+)';/g)) {
    if (match[2] !== '@forge/react') continue;
    const named = match[1].match(/\{([\s\S]*?)\}/);
    if (!named) continue;
    found.push(...named[1].split(',').map((name) => name.trim()).filter(Boolean));
  }
  return found;
}

for (const file of SCREENS) {
  const source = readFileSync(file, 'utf8');
  const imported = importedComponents(source);
  const name = file.split('/').pop();

  if (source.includes('ForgeReconciler.render')) {
    test(`${name}: entry file imports ForgeReconciler`, () => {
      assert.match(source, /import\s+ForgeReconciler\b[\s\S]*?from\s*'@forge\/react'/);
    });
  }

  for (const component of imported) {
    // User has no generated props file in forge-react-types; the export check still covers it.
    if (!existsSync(join(TYPES, `${component}Props.codegen.d.ts`))) continue;

    test(`${name}: ${component} props exist`, () => {
      const declared = declaredProps(component);
      const forbidden = FORBIDDEN[component] ?? {};

      for (const attributes of tags(source, component)) {
        for (const prop of usedProps(attributes)) {
          if (forbidden[prop]) {
            assert.fail(`<${component} ${prop}=...> — ${forbidden[prop]}`);
          }
          assert.ok(declared.has(prop), `<${component}> has no prop \`${prop}\``);
        }
      }
    });
  }

  test(`${name}: appearance values are real`, () => {
    for (const attributes of tags(source, 'SectionMessage')) {
      const appearance = attributes.match(/appearance="([^"]+)"/)?.[1];
      if (appearance) {
        assert.ok(
          ['information', 'warning', 'error', 'success', 'discovery'].includes(appearance),
          `SectionMessage appearance "${appearance}" is not one of the five`,
        );
      }
    }

    for (const attributes of tags(source, 'Lozenge')) {
      const appearance = attributes.match(/appearance="([^"]+)"/)?.[1];
      if (appearance) {
        assert.ok(
          ['default', 'inprogress', 'moved', 'new', 'removed', 'success'].includes(appearance),
          `Lozenge appearance "${appearance}" is not one of the six`,
        );
      }
    }
  });

  test(`${name}: every @forge/react import is exported`, () => {
    // The package entry, the component declarations and the hooks it re-exports. `out/types`
    // is deliberately excluded: those are internal types, not package exports.
    const dirs = ['node_modules/@forge/react/out/components', 'node_modules/@forge/react/out/hooks'];
    const files = [
      ...dirs.flatMap((dir) =>
        readdirSync(dir, { recursive: true })
          .filter((entry) => String(entry).endsWith('.d.ts'))
          .map((entry) => join(dir, String(entry))),
      ),
      'node_modules/@forge/react/out/index.d.ts',
    ];
    const exported = new Set(
      files.flatMap((entry) => {
        const source = readFileSync(entry, 'utf8');
        return [
          ...[...source.matchAll(/export declare (?:const|function) (\w+)/g)].map((m) => m[1]),
          ...[...source.matchAll(/export \{([^}]+)\}/g)].flatMap((group) =>
            group[1].split(',').map((name) => name.trim().split(/\s+as\s+/).pop()),
          ),
        ];
      }),
    );
    for (const component of imported) {
      assert.ok(exported.has(component), `@forge/react does not export \`${component}\``);
    }
  });
}
