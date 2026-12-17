#!/usr/bin/env node
/**
 * Runs the real analyzer against a real model. Nothing is persisted: this is the pre-deploy
 * check that the prompt, the parsing and the span anchoring work with a live model.
 *
 *   DOCWIZ_LLM_API_KEY=... npm run analyze:live
 *
 * Defaults to OpenRouter + z-ai/glm-5.3:free, the model that measured best of those we tried.
 * The model reasons before answering, so the token budget must cover thinking *and* output:
 * a 24-segment document needs roughly 20k completion tokens or the answer comes back empty.
 */
import { readFile } from 'node:fs/promises';

import { buildAnnotations } from '../src/core/analyze.js';
import { parseCandidates } from '../src/core/extract.js';
import { buildAnalysisPrompt } from '../src/core/prompt.js';
import { segmentText } from '../src/core/spans.js';
import { HttpLlm } from '../src/infrastructure/llm/http-llm.js';

process.env.DOCWIZ_LLM_BASE_URL ??= 'https://openrouter.ai/api/v1';
process.env.DOCWIZ_LLM_MODEL ??= 'z-ai/glm-5.3:free';
process.env.DOCWIZ_LLM_TIMEOUT ??= '300000';

const file = process.argv[2] ?? 'test/fixtures/external/adr-readme.md';
const segmentBudget = Number(process.env.DOCWIZ_SEGMENTS ?? 8);
// Reasoning models spend completion tokens thinking, so the cap must leave room for both.
const maxTokens = Number(process.env.DOCWIZ_MAX_TOKENS ?? 20000);

const text = await readFile(file, 'utf8');
const allSegments = segmentText(text);
const segments = allSegments.slice(0, segmentBudget);

const llm = new HttpLlm();
const started = Date.now();
const response = await llm.complete({
  messages: buildAnalysisPrompt({ segments, title: file }),
  maxCompletionTokens: maxTokens,
});
const elapsed = Date.now() - started;

const { candidates, dropped: malformed } = parseCandidates(response.text);
const { annotations, dropped } = buildAnnotations({
  documentId: 'live-check',
  versionNumber: 1,
  text,
  segments,
  candidates,
  author: { accountId: 'metadata-only', displayName: 'From Atlassian metadata' },
  authorSource: 'version_history',
  createdAt: new Date(),
});

console.log(`model      ${response.model}`);
console.log(`segments   ${segments.length} of ${allSegments.length} (${text.length} chars)`);
console.log(`tokens     in ${response.usage.tokensIn} / out ${response.usage.tokensOut} in ${elapsed} ms`);
console.log(`candidates ${candidates.length} accepted, ${annotations.length} kept\n`);

for (const annotation of annotations) {
  console.log(
    `[${annotation.priority.padEnd(8)}] ${annotation.category.padEnd(11)} ${annotation.spanStart}-${annotation.spanEnd} "${annotation.quoteExcerpt.slice(0, 90)}"`,
  );
}

if (dropped.length > 0 || malformed.length > 0) {
  console.log('\ndropped');
  for (const entry of [...malformed, ...dropped]) {
    console.log(`  ${entry.reason}: ${JSON.stringify(entry.candidate?.quote ?? entry.item).slice(0, 100)}`);
  }
}
