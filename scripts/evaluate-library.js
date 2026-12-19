#!/usr/bin/env node
/**
 * Runs the real analyzer over the fourteen-page Docwiz Sample Library and reports precision,
 * recall and priority agreement against the hand labels in
 * `test/fixtures/sample-library/expected/`.
 *
 *   npm run eval:library
 *   DOCWIZ_EVAL_OUT=/tmp/docwiz-library.json npm run eval:library
 *
 * This makes live model calls and needs DOCWIZ_LLM_* in .env. The corpus is the same text the
 * seeding script puts on the site (`scripts/lib/sample-pages.js`), so a number here describes the
 * pages a reviewer can open. Every published finding that matches no label is printed: the report
 * is an error rate, not a score.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { aggregateEvaluations, evaluateFindings, normalizeForEval } from '../src/core/evaluate.js';
import { analyzeDocument } from '../src/core/use-cases/analyze-document.js';
import { FixtureSource } from '../src/infrastructure/confluence/fixture-source.js';
import { HttpLlm } from '../src/infrastructure/llm/http-llm.js';
import {
  InMemoryAnnotationRepository,
  InMemoryDocumentRepository,
} from '../src/infrastructure/memory/repositories.js';
import { SAMPLE_LIBRARY_CORPUS_DIR, SAMPLE_LIBRARY_EXPECTED_DIR } from '../test/fixtures/index.js';

const outPath = process.env.DOCWIZ_EVAL_OUT ?? null;
const now = new Date();
const source = new FixtureSource(SAMPLE_LIBRARY_CORPUS_DIR);
const llm = new HttpLlm();
const expectedFiles = (await readdir(SAMPLE_LIBRARY_EXPECTED_DIR)).filter((name) => name.endsWith('.json')).sort();

const results = [];
const falsePositiveExamples = [];
const violationExamples = [];

for (const file of expectedFiles) {
  const expected = JSON.parse(await readFile(join(SAMPLE_LIBRARY_EXPECTED_DIR, file), 'utf8'));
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
  const priorityAgreement = evaluated.matched.filter(
    (entry) => entry.finding.priority === entry.expectation.priority,
  ).length;

  // Strict scoring needs the category to be right as well as the quote. That is the published
  // number, but it hides the difference between "found the claim under another category" and
  // "found something that is not in the text", so both are counted separately here.
  const matchedLabels = new Set(evaluated.matched.map((entry) => entry.expectation));
  const unmatchedLabels = (expected.expectations ?? [])
    .filter((label) => label.mustFind !== false && !matchedLabels.has(label));
  const categoryMismatches = [];
  const unlabelled = [];
  for (const entry of evaluated.falsePositives) {
    const quote = normalizeForEval(entry.finding.quoteExcerpt);
    const sameClaim = unmatchedLabels.find((label) => quote.includes(normalizeForEval(label.quote)));
    if (sameClaim) {
      categoryMismatches.push({
        quote: entry.finding.quoteExcerpt,
        labelledAs: sameClaim.category,
        publishedAs: entry.finding.category,
      });
    } else if (!entry.matchedNegativeExpectation) {
      unlabelled.push({
        quote: entry.finding.quoteExcerpt,
        category: entry.finding.category,
        priority: entry.finding.priority,
      });
    }
  }

  results.push({
    ...evaluated,
    file,
    title: expected.title ?? null,
    model: analysis.model,
    priorityAgreement,
    categoryMismatches,
    unlabelled,
  });

  for (const entry of evaluated.falsePositives) {
    falsePositiveExamples.push({
      documentId: expected.documentId,
      title: expected.title ?? null,
      category: entry.finding.category,
      priority: entry.finding.priority,
      quote: entry.finding.quoteExcerpt,
      optionalLabel: entry.matchedNegativeExpectation?.quote ?? null,
    });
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
    `${(expected.title ?? expected.documentId).padEnd(52)} ${String(findings.length).padStart(2)} findings  ` +
      `precision ${(evaluated.precision * 100).toFixed(0).padStart(3)}% (${evaluated.truePositives}/${evaluated.totalFindings})  ` +
      `recall ${(evaluated.recall * 100).toFixed(0).padStart(3)}% (${evaluated.truePositives}/${evaluated.totalExpected})`,
  );
}

const aggregate = aggregateEvaluations(results);
const priorityAgreement = results.reduce((sum, row) => sum + row.priorityAgreement, 0);
const optionalMatches = falsePositiveExamples.filter((example) => example.optionalLabel).length;
const categoryMismatches = results.flatMap((row) => row.categoryMismatches);
const unlabelled = results.flatMap((row) => row.unlabelled);
const claimTruePositives = aggregate.truePositives + categoryMismatches.length;
const claimPrecision = aggregate.totalFindings === 0 ? 1 : claimTruePositives / aggregate.totalFindings;
const claimRecall = aggregate.totalExpected === 0 ? 1 : claimTruePositives / aggregate.totalExpected;

console.log('\nOverall');
console.log(`  pages: ${results.length}`);
console.log(`  findings published: ${aggregate.totalFindings}`);
console.log(`  labels (must find): ${aggregate.totalExpected}`);
console.log(`  true positives: ${aggregate.truePositives}`);
console.log(`  precision: ${(aggregate.precision * 100).toFixed(1)}%`);
console.log(`  recall:    ${(aggregate.recall * 100).toFixed(1)}%`);
console.log(`  f1:        ${(aggregate.f1 * 100).toFixed(1)}%`);
console.log(`  priority agreement among matches: ${priorityAgreement}/${aggregate.truePositives}`);
console.log(`  attribution policy violations: ${aggregate.violations}`);
console.log(`  unmatched findings that hit an optional label: ${optionalMatches}`);
console.log(`  same claim, different category: ${categoryMismatches.length}`);
console.log(`  findings with no label at all: ${unlabelled.length}`);
console.log(
  `  claim-level precision/recall (category ignored): ${(claimPrecision * 100).toFixed(1)}% / ${(claimRecall * 100).toFixed(1)}%`,
);
console.log('\nBy category');
for (const [category, row] of Object.entries(aggregate.byCategory)) {
  console.log(
    `  ${category.padEnd(12)} precision ${(row.precision * 100).toFixed(0).padStart(3)}% (${row.truePositives}/${row.findings}), ` +
      `recall ${(row.recall * 100).toFixed(0).padStart(3)}% (${row.truePositives}/${row.expected})`,
  );
}

if (falsePositiveExamples.length > 0) {
  console.log('\nUnmatched findings (counted as false positives)');
  for (const example of falsePositiveExamples) {
    console.log(
      `  [${example.category}/${example.priority}] ${JSON.stringify(example.quote.slice(0, 100))}` +
        `${example.optionalLabel ? ` (optional label: ${example.optionalLabel})` : ''}`,
    );
  }
}
if (categoryMismatches.length > 0) {
  console.log('\nSame claim, different category');
  for (const row of categoryMismatches) {
    console.log(`  labelled ${row.labelledAs}, published ${row.publishedAs}: ${JSON.stringify(row.quote.slice(0, 90))}`);
  }
}
if (unlabelled.length > 0) {
  console.log('\nFindings with no label at all (read these: either a label gap or an invention)');
  for (const row of unlabelled) {
    console.log(`  [${row.category}/${row.priority}] ${JSON.stringify(row.quote.slice(0, 100))}`);
  }
}
if (violationExamples.length > 0) {
  console.log('\nAttribution policy violations');
  for (const example of violationExamples) {
    console.log(`  /${example.pattern}/ ${JSON.stringify(example.quote.slice(0, 90))}`);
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
        priorityAgreement,
        optionalMatches,
        claimLevel: {
          truePositives: claimTruePositives,
          precision: claimPrecision,
          recall: claimRecall,
          categoryMismatches,
          unlabelled,
        },
        documents: results.map((row) => ({
          documentId: row.documentId,
          title: row.title,
          totalFindings: row.totalFindings,
          totalExpected: row.totalExpected,
          truePositives: row.truePositives,
          precision: row.precision,
          recall: row.recall,
          priorityAgreement: row.priorityAgreement,
          categoryMismatches: row.categoryMismatches,
          unlabelled: row.unlabelled,
          falseNegatives: row.falseNegatives,
          falsePositives: row.falsePositives.map((entry) => ({
            category: entry.finding.category,
            priority: entry.finding.priority,
            quote: entry.finding.quoteExcerpt,
            optionalLabel: entry.matchedNegativeExpectation?.quote ?? null,
          })),
        })),
        violationExamples,
      },
      null,
      2,
    ),
  );
  console.log(`\nreport written to ${outPath}`);
}
