import { assertInstant } from '../../core/instant.js';
import { indexSpace } from '../../core/use-cases/index-space.js';
import { ConfluenceSource } from '../../infrastructure/confluence/confluence-source.js';
import { migrate } from '../../infrastructure/storage/sql/migrate.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlCorpusRepository } from '../../infrastructure/storage/sql/repositories/corpus-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlSpaceRepository } from '../../infrastructure/storage/sql/repositories/space-repository.js';

/**
 * The `crawl` queue consumer: one space per message, used by the settings screen's
 * "Index this space" button for an immediate backfill instead of waiting for the daily
 * sweep. The crawl is resumable and refused while another run holds the claim, so this
 * handler is a thin wrapper around the same `indexSpace` use case the schedule calls.
 *
 * A crawl spends no model tokens, so no llm_usage ledger row is written here.
 */
export async function handler(event) {
  const body = event?.body ?? {};
  const spaceKey = String(body.spaceKey ?? '');
  if (!spaceKey) throw new Error('crawl event carries no spaceKey');

  const requestedAt = new Date(body.requestedAt ?? '');
  assertInstant(requestedAt, 'crawl requestedAt');

  // A fresh install can be crawled before the install path has created any tables.
  await migrate();

  const result = await indexSpace({
    spaceKey,
    source: new ConfluenceSource(),
    documentRepository: new SqlDocumentRepository(),
    corpusRepository: new SqlCorpusRepository(),
    spaceRepository: new SqlSpaceRepository(),
    configRepository: new SqlConfigRepository(),
    now: requestedAt,
  });

  console.log(
    JSON.stringify({
      component: 'crawl-space',
      spaceKey,
      claimed: result.claimed,
      indexed: result.indexed,
      skipped: result.skipped,
      failed: result.failed,
      complete: result.complete,
      stopped: result.stopped,
      retired: result.retired ?? 0,
      reason: result.reason ?? null,
    }),
  );

  // A count is not a diagnosis. The two pages that failed here could not be identified from
  // "2 page(s) failed" and the next run skipped them, so each failure names its page and reason.
  for (const failure of result.failures ?? []) {
    console.error(
      JSON.stringify({
        component: 'crawl-page-failed',
        spaceKey,
        documentId: failure.documentId,
        error: failure.error,
      }),
    );
  }

  return result;
}
