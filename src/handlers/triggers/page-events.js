import { Queue } from '@forge/events';

import { isSchemaMissingError } from '../../core/schema-error.js';
import { enqueueAnalysis } from '../../core/use-cases/enqueue-analysis.js';
import { migrate } from '../../infrastructure/storage/sql/migrate.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlJobRepository } from '../../infrastructure/storage/sql/repositories/job-repository.js';
import { SqlLlmUsageRepository } from '../../infrastructure/storage/sql/repositories/llm-usage-repository.js';

/**
 * Product event entry point. The trigger function only decides and enqueues: it has to finish
 * inside the trigger timeout, so the model call stays in the analysis consumer.
 *
 * Errors are rethrown so Forge retries. A retry is safe because the job id is derived from
 * (document, version): the second delivery loses the claim instead of running the model again.
 */
export async function handler(event) {
  const startedAt = Date.now();

  const deps = () => ({
    queue: new Queue({ key: 'analysis' }),
    documentRepository: new SqlDocumentRepository(),
    jobRepository: new SqlJobRepository(),
    configRepository: new SqlConfigRepository(),
    llmUsageRepository: new SqlLlmUsageRepository(),
  });

  try {
    let result;
    try {
      result = await enqueueAnalysis(event, deps());
    } catch (error) {
      if (!isSchemaMissingError(error)) throw error;
      // The first event on a fresh install arrives before any DDL has run.
      await migrate();
      result = await enqueueAnalysis(event, deps());
    }

    console.log(JSON.stringify({ component: 'page-events', ...result, durationMs: Date.now() - startedAt }));
    return result;
  } catch (error) {
    console.error(
      JSON.stringify({
        component: 'page-events',
        eventType: (event?.body ?? event)?.eventType ?? null,
        error: error.message,
        durationMs: Date.now() - startedAt,
      }),
    );
    throw error;
  }
}
