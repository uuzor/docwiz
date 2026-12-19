#!/usr/bin/env node
/**
 * Runs the real analyzer over the five golden corpus documents and reports precision/recall
 * against the labelled expectations in test/fixtures/expected/.
 *
 *   npm run eval:golden
 *   DOCWIZ_EVAL_OUT=/tmp/docwiz-eval.json npm run eval:golden
 *
 * This makes live model calls (and therefore needs DOCWIZ_LLM_* in .env). Every published finding
 * that is not matched to a golden expectation is reported as a false positive; the report never
 * hides unmatched findings.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { aggregateEvaluations, evaluateFindings } from '../src/core/evaluate.js';
import { analyzeDocument } from '../src/core/use-cases/analyze-document.js';
import { FixtureSource } from '../src/infrastructure/confluence/fixture-source.js';
import { HttpLlm } from '../src/infrastructure/llm/http-llm.js';
import {
  InMemoryAnnotationRepository,
  InMemoryDocumentRepository,
} from '../src/infrastructure/memory/repositories.js';
import { CORPUS_DIR, EXPECTED_DIR } from '../test/fixtures/index.js';

const outPath = process.env.DOCWIZ_EVAL_OUT ?? null;
const now = new Date();
const source = new FixtureSource(CORPUS_DIR);
const llm = new HttpLlm();
const expectedFiles = (await readdir(EXPECTED_DIR)).filter((name) => name.endsWith('.json')).sort();

const results = [];
const falsePositiveExamples = [];
const violationExamples = [];

for (const file of expectedFiles) {
  const expected = JSON.parse(await readFile(join(EXPECTED_DIR, file), 'utf8'));
  const documentRepository = new InMemoryDocumentRepository();
  const annotationRepository = new InMemoryAnnotationRepository({ documentRepository });

  const analysis = await analyzeDocument({
    documentId: expected.documentId,
    source,
    documentRepository,
    annotationRepository,
    llm,
    now,
  });

  const document = await documentRepository.findById(expected.documentId);
  const findings = (await annotationRepository.listByDocument(expected.documentId))
    .filter((finding) => finding.versionNumber === document.analyzedVersion)
    .filter((finding) => finding.status !== 'superseded')
    .map((finding) => ({
      id: finding.id,
      category: finding.category,
      priority: finding.priority,
      confidence: finding.confidence,
      status: finding.status,
      quoteExcerpt: finding.quoteExcerpt,
      reason: finding.reason,
      nextStep: finding.nextStep,
      quoteHash: finding.quoteHash,
    }));

  const evaluated = evaluateFindings({ documentId: expected.documentId, expected, findings });
  results.push({ ...evaluated, file, model: analysis.model });

  for (const entry of evaluated.falsePositives) {
    if (falsePositiveExamples.length < 12) {
      falsePositiveExamples.push({
        documentId: expected.documentId,
        category: entry.finding.category,
        quote: entry.finding.quoteExcerpt,
        confidence: entry.finding.confidence,
        negativeExpectation: entry.matchedNegativeExpectation?.quote ?? null,
      });
    }
  }
  for (const entry of evaluated.violations) {
    violationExamples.push({
      documentId: expected.documentId,
      pattern: entry.pattern,
      quote: entry.finding.quoteExcerpt,
      reason: entry.reason,
    });
  }

  console.log(
    `${expected.documentId}: precision ${(evaluated.precision * 100).toFixed(0)}% (${evaluated.truePositives}/${evaluated.totalFindings}), recall ${(evaluated.recall * 100).toFixed(0)}% (${evaluated.truePositives}/${evaluated.totalExpected})`,
  );
}

const aggregate = aggregateEvaluations(results);
console.log('\nOverall');
console.log(`  findings: ${aggregate.totalFindings}`);
console.log(`  golden expected: ${aggregate.totalExpected}`);
console.log(`  true positives: ${aggregate.truePositives}`);
console.log(`  precision: ${(aggregate.precision * 100).toFixed(1)}%`);
console.log(`  recall:    ${(aggregate.recall * 100).toFixed(1)}%`);
console.log(`  f1:        ${(aggregate.f1 * 100).toFixed(1)}%`);
console.log(`  policy violations: ${aggregate.violations}`);
console.log('\nBy category');
for (const [category, row] of Object.entries(aggregate.byCategory)) {
  console.log(
    `  ${category.padEnd(12)} precision ${(row.precision * 100).toFixed(0)}% (${row.truePositives}/${row.findings}), recall ${(row.recall * 100).toFixed(0)}% (${row.truePositives}/${row.expected})`,
  );
}

if (falsePositiveExamples.length > 0) {
  console.log('\nFalse-positive examples');
  for (const example of falsePositiveExamples) {
    console.log(
      `  ${example.documentId} [${example.category}] ${JSON.stringify(example.quote.slice(0, 90))}${example.negativeExpectation ? ` (matched mustNotFind: ${example.negativeExpectation})` : ''}`,
    );
  }
}
if (violationExamples.length > 0) {
  console.log('\nAttribution policy violations');
  for (const example of violationExamples) {
    console.log(`  ${example.documentId} /${example.pattern}/ ${JSON.stringify(example.quote.slice(0, 90))}`);
  }
}

if (outPath) {
  await writeFile(
    outPath,
    JSON.stringify(
      {
        generatedAt: now.toISOString(),
        model: process.env.DOCWIZ_LLM_MODEL ?? 'configured by environment',
        aggregate,
        documents: results,
        falsePositiveExamples,
        violationExamples,
      },
      null,
      2,
    ),
  );
  console.log(`\nreport written to ${outPath}`);
}
