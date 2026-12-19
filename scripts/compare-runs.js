#!/usr/bin/env node
/**
 *   node scripts/compare-runs.js run-a.json run-b.json
 */
import { readFileSync } from 'node:fs';

import { compareAnnotationSets } from './lib/compare.js';

const [pathA, pathB] = process.argv.slice(2);
if (!pathA || !pathB) {
  console.error('usage: node scripts/compare-runs.js <a.json> <b.json>');
  process.exit(1);
}

const a = JSON.parse(readFileSync(pathA, 'utf8'));
const b = JSON.parse(readFileSync(pathB, 'utf8'));
const result = compareAnnotationSets(a, b);

console.log(`${a.promptVersion ?? '?'} batch=${a.batchSize} vs ${b.promptVersion ?? '?'} batch=${b.batchSize}`);
console.log(`kept        ${result.keptA} vs ${result.keptB}`);
console.log(`shared      ${result.shared}`);
console.log(`overlap     ${(result.jaccard * 100).toFixed(0)}% (jaccard)`);

if (result.onlyA.length > 0) console.log(`only in A   ${result.onlyA.length}: ${result.onlyA.map(short).join(', ')}`);
if (result.onlyB.length > 0) console.log(`only in B   ${result.onlyB.length}: ${result.onlyB.map(short).join(', ')}`);

function short(key) {
  const [category, hash] = key.split(':');
  const found = [...a.annotations, ...b.annotations].find((item) => item.quoteHash === hash);
  return `${category}/${found ? found.quoteExcerpt.slice(0, 30) : hash.slice(0, 8)}`;
}
