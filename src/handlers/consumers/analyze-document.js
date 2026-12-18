import { assertInstant } from '../../core/instant.js';
import { analyzeDocument } from '../../core/use-cases/analyze-document.js';
import { ConfluenceSource } from '../../infrastructure/confluence/confluence-source.js';
import { ForgeLlm } from '../../infrastructure/llm/forge-llm.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { migrate } from '../../infrastructure/storage/sql/migrate.js';

/**
 * Analysis runs here because a consumer gets 900 seconds and the resolver gets 25. The event body
 * carries the instant the user asked for analysis, so a Forge retry re-runs the same logical job
 * rather than inventing a new one.
 */
export async function handler(event) {
  const body = event?.body ?? {};
  const documentId = String(body.documentId ?? '');
  if (!documentId) throw new Error('analysis event carries no documentId');

  const requestedAt = new Date(body.requestedAt ?? '');
  assertInstant(requestedAt, 'analysis requestedAt');

  // Nothing pushes to the schema queue yet, and a fresh install has no tables. The runner records
  // applied operations per installation, so this is a no-op after the first run.
  await migrate();

  const result = await analyzeDocument({
    documentId,
    source: new ConfluenceSource(),
    documentRepository: new SqlDocumentRepository(),
    annotationRepository: new SqlAnnotationRepository(),
    llm: new ForgeLlm(),
    now: requestedAt,
  });

  // Kept small: log lines are capped per invocation and the result is already in SQL.
  console.log(
    `analyzed ${result.documentId} v${result.version}: ${result.kept} kept, ${result.superseded} superseded, ${result.retired} retired`,
  );

  return result;
}
