import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const CORPUS_DIR = join(here, 'corpus');
export const EXPECTED_DIR = join(here, 'expected');

/** The fourteen-page Docwiz Sample Library: the same text the seeding script puts on the site. */
export const SAMPLE_LIBRARY_CORPUS_DIR = join(here, 'sample-library', 'corpus');
export const SAMPLE_LIBRARY_EXPECTED_DIR = join(here, 'sample-library', 'expected');

export async function loadExpected(documentId) {
  const files = (await readdir(EXPECTED_DIR)).filter((name) => name.endsWith('.json'));
  for (const file of files) {
    const parsed = JSON.parse(await readFile(join(EXPECTED_DIR, file), 'utf8'));
    if (parsed.documentId === documentId) return parsed;
  }
  return null;
}
