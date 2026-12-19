#!/usr/bin/env node
/**
 * Runs the real analyzer against a real model. Nothing is persisted: this is the pre-deploy
 * check that the prompt, the parsing and the span anchoring work with a live model.
 *
 *   cp .env.example .env    # then fill in DOCWIZ_LLM_API_KEY
 *   npm run analyze:live
 *
 * Defaults to OpenRouter + z-ai/glm-5.3:free. The model reasons before answering, so the token
 * budget must cover thinking *and* output: a 24-segment document needs roughly 20k completion
 * tokens or the answer comes back empty.
 *
 * DOCWIZ_BATCH=N sends N segments per request instead of the whole document. Small models lose
 * recall as the prompt grows, so this is the knob that decides whether a model is usable.
 */
import { writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';

import { buildAnnotations } from '../src/core/analyze.js';
import { parseConfidenceFloor, parseMaxFindings } from '../src/core/analysis-settings.js';
import { calibrate } from '../src/core/calibrate.js';
import { parseCandidates } from '../src/core/extract.js';
import { DEFAULT_PROMPT_VERSION, buildAnalysisPrompt } from '../src/core/prompt.js';
import { segmentText } from '../src/core/spans.js';
import { HttpLlm } from '../src/infrastructure/llm/http-llm.js';

process.env.DOCWIZ_LLM_BASE_URL ??= 'https://openrouter.ai/api/v1';
process.env.DOCWIZ_LLM_MODEL ??= 'z-ai/glm-5.3:free';
process.env.DOCWIZ_LLM_TIMEOUT ??= '300000';

const file = process.argv[2] ?? 'test/fixtures/external/adr-readme.md';
const segmentBudget = Number(process.env.DOCWIZ_SEGMENTS ?? 8);
const maxTokens = Number(process.env.DOCWIZ_MAX_TOKENS ?? 20000);
const batchSize = Number(process.env.DOCWIZ_BATCH ?? 0);
const promptVersion = process.env.DOCWIZ_PROMPT ?? DEFAULT_PROMPT_VERSION;
const outPath = process.env.DOCWIZ_OUT ?? null;

const text = await readFile(file, 'utf8');
const allSegments = segmentText(text);
const segments = allSegments.slice(0, segmentBudget);
const batches = batchSize > 0 ? chunk(segments, batchSize) : [segments];

const llm = new HttpLlm();
const candidates = [];
const malformed = [];
const startedAt = Date.now();
let tokensIn = 0;
let tokensOut = 0;
let model = null;
let failures = 0;

for (const [index, batch] of batches.entries()) {
  const batchStarted = Date.now();

  try {
    const response = await completeWithRetry(llm, {
      messages: buildAnalysisPrompt({ segments: batch, title: file, version: promptVersion }),
      maxCompletionTokens: maxTokens,
    });

    model = response.model;
    tokensIn += response.usage.tokensIn;
    tokensOut += response.usage.tokensOut;

    const parsed = parseCandidates(response.text);
    candidates.push(...parsed.candidates);
    malformed.push(...parsed.dropped);

    if (batches.length > 1) {
      const seconds = ((Date.now() - batchStarted) / 1000).toFixed(1);
      console.log(`  batch ${index + 1}/${batches.length}: ${parsed.candidates.length} candidates in ${seconds}s`);
    }
  } catch (error) {
    failures += 1;
    const message = String(error?.message ?? error).slice(0, 120);
    console.log(`  batch ${index + 1}/${batches.length} failed: ${error.code ?? 'error'} ${message}`);
  }
}

const elapsed = Date.now() - startedAt;
const { annotations: proposed, dropped } = buildAnnotations({
  documentId: 'live-check',
  versionNumber: 1,
  text,
  segments,
  candidates,
  author: { accountId: 'metadata-only', displayName: 'From Atlassian metadata' },
  authorSource: 'version_history',
  createdAt: new Date(),
});

// Measure what production would publish, not what the model proposed: the floor, the merge and
// the cap are part of the pipeline now, and a comparison that skips them flatters the model.
// Production reads the thresholds from app_config per space; this script has no config store,
// so DOCWIZ_CONFIDENCE_FLOOR / DOCWIZ_MAX_FINDINGS mirror a configured space, and the built-in
// defaults otherwise match production's defaults.
const { kept: annotations, suppressed } = calibrate({
  annotations: proposed,
  confidenceFloor: parseConfidenceFloor(process.env.DOCWIZ_CONFIDENCE_FLOOR),
  maxFindings: parseMaxFindings(process.env.DOCWIZ_MAX_FINDINGS),
});

if (outPath) {
  await writeFile(
    outPath,
    JSON.stringify(
      {
        model,
        promptVersion,
        batchSize,
        segments: segments.length,
        tokensIn,
        tokensOut,
        elapsedMs: elapsed,
        failures,
        annotations: annotations.map(({ category, priority, spanStart, spanEnd, quoteHash, quoteExcerpt, confidence, status }) => ({
          category,
          priority,
          spanStart,
          spanEnd,
          quoteHash,
          quoteExcerpt,
          confidence,
          status,
        })),
        proposed: proposed.length,
        suppressed: {
          lowConfidence: suppressed.lowConfidence,
          overlapping: suppressed.overlapping,
          overCap: suppressed.overCap,
        },
        dropped: [...malformed, ...dropped].map((entry) => entry.reason),
      },
      null,
      2,
    ),
  );
}

console.log(`prompt     ${promptVersion}`);
console.log(
  `calibration floor ${parseConfidenceFloor(process.env.DOCWIZ_CONFIDENCE_FLOOR)}, cap ${parseMaxFindings(process.env.DOCWIZ_MAX_FINDINGS)}`,
);
console.log(`model      ${model ?? '(none)'}`);
console.log(`segments   ${segments.length} of ${allSegments.length} in ${batches.length} batch(es), ${failures} failed`);
console.log(`tokens     in ${tokensIn} / out ${tokensOut} in ${(elapsed / 1000).toFixed(1)}s`);
console.log(`candidates ${candidates.length} parsed, ${annotations.length} kept, suppressed ${suppressed.overlapping} merged/${suppressed.lowConfidence} low/${suppressed.overCap} capped\n`);

for (const annotation of annotations) {
  console.log(
    `[${annotation.priority.padEnd(8)}] ${annotation.category.padEnd(11)} ${annotation.spanStart}-${annotation.spanEnd} "${annotation.quoteExcerpt.slice(0, 80)}"`,
  );
}

if (dropped.length > 0 || malformed.length > 0) {
  console.log('\ndropped');
  for (const entry of [...malformed, ...dropped]) {
    console.log(`  ${entry.reason}: ${JSON.stringify(entry.candidate?.quote ?? entry.item).slice(0, 100)}`);
  }
}

/**
 * Free tiers rate-limit per minute, and batching multiplies requests. Without backoff the
 * experiment would measure the quota rather than the model.
 */
async function completeWithRetry(llm, request, { attempts = 5, baseDelayMs = 3000 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await llm.complete(request);
    } catch (error) {
      const retryable = error.code === 'rate_limited' || error.code === 'timeout';
      if (!retryable || attempt >= attempts) throw error;

      const delay = Math.min(error.retryAfterMs ?? baseDelayMs * 2 ** (attempt - 1), 30_000);
      console.log(`  retry ${attempt} after ${delay}ms (${error.code})`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function chunk(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}
