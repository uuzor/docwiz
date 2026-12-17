import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const CORPUS_DIR = join(here, 'corpus');
export const EXPECTED_DIR = join(here, 'expected');

export async function loadExpected(documentId) {
  const files = (await readdir(EXPECTED_DIR)).filter((name) => name.endsWith('.json'));
  for (const file of files) {
    const parsed = JSON.parse(await readFile(join(EXPECTED_DIR, file), 'utf8'));
    if (parsed.documentId === documentId) return parsed;
  }
  return null;
}
