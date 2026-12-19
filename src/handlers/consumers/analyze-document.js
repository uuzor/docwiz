import { llmUsageId } from '../../core/ids.js';
import { assertInstant } from '../../core/instant.js';
import { analyzeDocument } from '../../core/use-cases/analyze-document.js';
import { fetchAndIndexDocument } from '../../core/use-cases/index-document.js';
import { ConfluenceSource } from '../../infrastructure/confluence/confluence-source.js';
import { ForgeLlm } from '../../infrastructure/llm/forge-llm.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlCorpusRepository } from '../../infrastructure/storage/sql/repositories/corpus-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlJobRepository } from '../../infrastructure/storage/sql/repositories/job-repository.js';
import { SqlLlmUsageRepository } from '../../infrastructure/storage/sql/repositories/llm-usage-repository.js';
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
    // Budget-exhausted events arrive as index-only jobs: refresh the corpus for free
    // and stop before the model call. No ledger row — nothing was spent.
    if (body.indexOnly === true) {
      const indexed = await fetchAndIndexDocument({
        documentId,
        source: new ConfluenceSource(),
        documentRepository: new SqlDocumentRepository(),
        corpusRepository: new SqlCorpusRepository(),
        now: requestedAt,
      });

      if (jobId) await jobs.finish(jobId, 'succeeded', requestedAt, null);
      console.log(
        `indexed ${indexed.documentId} v${indexed.version}: ${indexed.blocks} blocks, ${indexed.links} links (index-only, no model call)`,
      );
      return { ...indexed, indexOnly: true };
    }

    const result = await analyzeDocument({
      documentId,
      source: new ConfluenceSource(),
      documentRepository: new SqlDocumentRepository(),
      annotationRepository: new SqlAnnotationRepository(),
      configRepository: new SqlConfigRepository(),
      corpusRepository: new SqlCorpusRepository(),
      llm: new ForgeLlm(),
      now: requestedAt,
    });

    await recordUsage({ documentId, versionNumber: result.version, jobId, requestedAt, result });

    if (jobId) await jobs.finish(jobId, 'succeeded', requestedAt, null);

    // Kept small: log lines are capped per invocation and the result is already in SQL.
    const { overlapping, lowConfidence, overCap } = result.suppressed;
    console.log(
      `analyzed ${result.documentId} v${result.version}: ${result.kept} kept, ${result.superseded} superseded, ${result.retired} retired, suppressed ${overlapping} merged/${lowConfidence} low/${overCap} capped`,
    );

    return result;
  } catch (error) {
    // A deleted page will never become readable by retrying. Tombstone it and close the job so a
    // queue redelivery does not hammer Confluence every few seconds for a page that is gone.
    if (error?.status === 404 || error?.code === 'page_not_found') {
      try {
        await new SqlDocumentRepository().markTrashed(documentId, { at: requestedAt });
        if (jobId) await jobs.finish(jobId, 'skipped', requestedAt, 'PAGE_NOT_FOUND');
      } catch (bookkeepingError) {
        console.error(`could not tombstone missing page ${documentId}: ${bookkeepingError.message}`);
      }
      console.warn(`docwiz page ${documentId} is gone from Confluence (404); marked trashed without retry`);
      return { documentId, skipped: true, reason: 'page_not_found' };
    }

    // A platform quota refusal spent no tokens but is still a ledger fact an admin
    // needs to see ("why did analysis stop?"), so it is recorded before the job closes.
    if (error?.code === 'quota_exceeded') {
      await recordUsage({ documentId, versionNumber: null, jobId, requestedAt, outcome: 'quota' });
    }

    // A job left `running` would swallow every later event for this version, so it is closed as
    // failed. Failed jobs are reclaimable, so the next edit retries the work.
    if (jobId) {
      try {
        await jobs.finish(jobId, 'failed', requestedAt, body.indexOnly === true ? 'INDEX_FAILED' : 'ANALYSIS_FAILED');
      } catch (bookkeepingError) {
        console.error(`could not close job ${jobId}: ${bookkeepingError.message}`);
      }
    }
    throw error;
  }
}

/**
 * Writes the token ledger row for this call. Best-effort by design: the findings are
 * already persisted and correct, so a ledger failure must not fail a successful
 * analysis (or burn a second model call on the retry). The derived id makes a
 * retried recording converge on the same row instead of double-counting spend.
 */
async function recordUsage({ documentId, versionNumber, jobId, requestedAt, result = null, outcome = 'ok' }) {
  try {
    await new SqlLlmUsageRepository().record({
      id: llmUsageId({ documentId, versionNumber, jobId, requestedAt }),
      documentId,
      model: result?.model ?? 'unknown',
      tokensIn: result?.usage?.tokensIn ?? 0,
      tokensOut: result?.usage?.tokensOut ?? 0,
      credits: 0,
      outcome,
      at: requestedAt,
    });
  } catch (recordError) {
    console.error(`could not record llm usage for ${documentId}: ${recordError.message}`);
  }
}
