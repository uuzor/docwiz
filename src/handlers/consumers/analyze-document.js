import { assertInstant } from '../../core/instant.js';
import { analyzeDocument } from '../../core/use-cases/analyze-document.js';
import { ConfluenceSource } from '../../infrastructure/confluence/confluence-source.js';
import { ForgeLlm } from '../../infrastructure/llm/forge-llm.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlJobRepository } from '../../infrastructure/storage/sql/repositories/job-repository.js';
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

  const jobId = body.jobId ? String(body.jobId) : null;
  const jobs = new SqlJobRepository();

  // A fresh install has no tables: DDL runs here rather than at install, because the install
  // handler races the eventual consistency of app permissions. The runner records applied
  // operations per installation, so this is a no-op after the first run.
  await migrate();
  if (jobId) await jobs.markRunning(jobId, requestedAt);

  try {
    const result = await analyzeDocument({
      documentId,
      source: new ConfluenceSource(),
      documentRepository: new SqlDocumentRepository(),
      annotationRepository: new SqlAnnotationRepository(),
      configRepository: new SqlConfigRepository(),
      llm: new ForgeLlm(),
      now: requestedAt,
    });

    if (jobId) await jobs.finish(jobId, 'succeeded', requestedAt, null);

    // Kept small: log lines are capped per invocation and the result is already in SQL.
    const { overlapping, lowConfidence, overCap } = result.suppressed;
    console.log(
      `analyzed ${result.documentId} v${result.version}: ${result.kept} kept, ${result.superseded} superseded, ${result.retired} retired, suppressed ${overlapping} merged/${lowConfidence} low/${overCap} capped`,
    );

    return result;
  } catch (error) {
    // A job left `running` would swallow every later event for this version, so it is closed as
    // failed. Failed jobs are reclaimable, so the next edit retries the work.
    if (jobId) {
      try {
        await jobs.finish(jobId, 'failed', requestedAt, 'ANALYSIS_FAILED');
      } catch (bookkeepingError) {
        console.error(`could not close job ${jobId}: ${bookkeepingError.message}`);
      }
    }
    throw error;
  }
}
