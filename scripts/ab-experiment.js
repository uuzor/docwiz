#!/usr/bin/env node
/**
 * Runs the prompt/batch matrix and reports overlap between repeated runs. Counts alone cannot
 * tell you whether a prompt got better, so every condition runs twice and is scored with the
 * same Jaccard metric as scripts/compare-runs.js.
 *
 *   npm run ab                              # v1 vs v2 at batch 0 and 1, 2 runs each
 *   DOCWIZ_AB_MODEL=... npm run ab
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { compareAnnotationSets } from './lib/compare.js';

const run = promisify(execFile);

const model = process.env.DOCWIZ_AB_MODEL ?? process.env.DOCWIZ_LLM_MODEL ?? 'z-ai/glm-5.3:free';
const segments = process.env.DOCWIZ_SEGMENTS ?? '8';
const runsPerCondition = Number(process.env.DOCWIZ_AB_RUNS ?? 2);
const matrix = [
  { prompt: 'v1', batch: 0 },
  { prompt: 'v1', batch: 1 },
  { prompt: 'v2', batch: 0 },
  { prompt: 'v2', batch: 1 },
  { prompt: 'v2', batch: 4 },
];

const outDir = join(tmpdir(), `docwiz-ab-${Date.now()}`);
await mkdir(outDir, { recursive: true });

const results = [];
for (const condition of matrix) {
  const outputs = [];

  for (let index = 1; index <= runsPerCondition; index += 1) {
    const path = join(outDir, `${condition.prompt}-b${condition.batch}-r${index}.json`);

    try {
      await run('node', ['--env-file-if-exists=.env', 'scripts/analyze-live.js'], {
        env: {
          ...process.env,
          DOCWIZ_LLM_MODEL: model,
          DOCWIZ_SEGMENTS: segments,
          DOCWIZ_PROMPT: condition.prompt,
          DOCWIZ_BATCH: String(condition.batch),
          DOCWIZ_OUT: path,
        },
        maxBuffer: 10 * 1024 * 1024,
      });
      outputs.push(JSON.parse(await readFile(path, 'utf8')));
    } catch (error) {
      const detail = String(error?.stderr ?? error?.message ?? error).split('\n').find((line) => line.includes('failed')) ?? 'run failed';
      console.log(`${condition.prompt} batch=${condition.batch} run ${index}: ${detail.trim().slice(0, 110)}`);
    }
  }

  if (outputs.length > 0) {
    results.push({
      ...condition,
      kept: outputs.map((output) => output.annotations.length),
      overlap:
        outputs.length > 1
          ? (compareAnnotationSets(outputs[0], outputs[1]).jaccard * 100).toFixed(0) + '%'
          : 'n/a',
      seconds: outputs.map((output) => Math.round(output.elapsedMs / 1000)),
    });
  }
}

console.log(`\nmodel ${model}, ${segments} segments, ${runsPerCondition} runs per condition\n`);
console.log('prompt  batch  kept          overlap  seconds');
for (const row of results) {
  console.log(
    `${row.prompt.padEnd(7)} ${String(row.batch).padEnd(6)} ${row.kept.join(', ').padEnd(13)} ${row.overlap.padEnd(8)} ${row.seconds.join(', ')}`,
  );
}

if (results.length === 0) console.log('\nno run produced output: check quota, credits and model availability');

await rm(outDir, { recursive: true, force: true });
