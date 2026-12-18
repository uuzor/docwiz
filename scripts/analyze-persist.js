#!/usr/bin/env node
/**
 * Runs the persistence use case end to end with a real model and in-memory repositories, then
 * prints exactly what the macro would render. Proves the chain the unit tests split apart:
 * source -> text -> prompt -> model -> verified spans -> stored annotations -> view.
 *
 *   npm run persist:demo            # document 8200002 from the fixture corpus
 *   npm run persist:demo -- 8200003
 */
import { buildAnnotationView } from '../src/core/annotation-view.js';
import { analyzeDocument } from '../src/core/use-cases/analyze-document.js';
import { FixtureSource } from '../src/infrastructure/confluence/fixture-source.js';
import { HttpLlm } from '../src/infrastructure/llm/http-llm.js';
import { InMemoryAnnotationRepository, InMemoryDocumentRepository } from '../src/infrastructure/memory/repositories.js';

const documentId = process.argv[2] ?? '8200002';
const source = new FixtureSource(new URL('../test/fixtures/corpus', import.meta.url).pathname);
const annotationRepository = new InMemoryAnnotationRepository();
const documentRepository = new InMemoryDocumentRepository();
const llm = new HttpLlm();

const result = await analyzeDocument({
  documentId,
  source,
  documentRepository,
  annotationRepository,
  llm,
  now: new Date(),
});

console.log(`analyzed   ${result.documentId} v${result.version} with ${result.model}`);
console.log(`stored     ${result.inserted} inserted, ${result.updated} updated`);
console.log(`carried    ${result.superseded} superseded, ${result.retired} retired`);
console.log(`tokens     in ${result.usage.tokensIn} / out ${result.usage.tokensOut}`);

if (result.dropped.length > 0) {
  console.log(`\nrefused    ${result.dropped.length}`);
  for (const entry of result.dropped) {
    console.log(`  ${entry.reason}: ${JSON.stringify(entry.candidate?.quote ?? entry.item).slice(0, 90)}`);
  }
}

const view = buildAnnotationView({
  document: await documentRepository.findById(documentId),
  annotations: await annotationRepository.listByDocument(documentId),
});

console.log(`\nmacro view: ${view.status} (version ${view.analyzedVersion}, counts ${JSON.stringify(view.counts)})\n`);
for (const annotation of view.annotations) {
  console.log(`[${annotation.priority.padEnd(8)}] ${annotation.category.padEnd(11)} "${annotation.quoteExcerpt.slice(0, 70)}"`);
  console.log(`           by ${annotation.authorAccountId ?? '(no author in metadata)'} · ${annotation.status}`);
}
