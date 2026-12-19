import { INDEX_SPACES_KEY, parseIndexedSpaces } from '../../core/corpus.js';
import { indexSpace } from '../../core/use-cases/index-space.js';
import { ConfluenceSource } from '../../infrastructure/confluence/confluence-source.js';
import { migrate } from '../../infrastructure/storage/sql/migrate.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlCorpusRepository } from '../../infrastructure/storage/sql/repositories/corpus-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlSpaceRepository } from '../../infrastructure/storage/sql/repositories/space-repository.js';

/**
 * The daily reconciliation crawl. It is not how a page stays fresh — an edit refreshes that page's
 * blocks inside the analysis consumer, which already holds the body — but it is how pages that
 * predate the install get indexed, and how a dropped event or a page nobody watched gets noticed.
 * It owns no state of its own: the space list comes from settings, the cursor and the run state come
 * from the previous invocation, so a killed run resumes where it stopped.
 *
 * The whole invocation shares one deadline rather than giving each space its own budget, because
 * three spaces at ten minutes each would be killed by Forge before the third one finished.
 */
export const HANDLER_BUDGET_MS = 10 * 60 * 1000;

export async function handler(event = {}) {
  const startedAt = Date.now();
  const at = new Date(startedAt);

  // A fresh install can be crawled before any page event has run, so the tables may not exist yet.
  await migrate();

  const config = new SqlConfigRepository();
  const spaceKeys = parseIndexedSpaces(await config.get(INDEX_SPACES_KEY));
  if (spaceKeys.length === 0) {
    console.log(JSON.stringify({ component: 'index-spaces', spaces: 0, reason: 'no_spaces_configured' }));
    return { spaces: 0, results: [] };
  }

  const results = [];
  for (const spaceKey of spaceKeys) {
    const remaining = Math.max(0, startedAt + HANDLER_BUDGET_MS - Date.now());
    if (remaining === 0) {
      results.push({ spaceKey, claimed: false, reason: 'budget_exhausted' });
      continue;
    }

    try {
      const result = await indexSpace({
        spaceKey,
        source: new ConfluenceSource(),
        documentRepository: new SqlDocumentRepository(),
        corpusRepository: new SqlCorpusRepository(),
        spaceRepository: new SqlSpaceRepository(),
        configRepository: config,
        now: at,
        budgetMs: remaining,
      });
      results.push(result);
      console.log(
        JSON.stringify({
          component: 'index-spaces',
          spaceKey,
          indexed: result.indexed,
          skipped: result.skipped,
          failed: result.failed,
          complete: result.complete,
          retired: result.retired ?? 0,
          reason: result.reason ?? null,
        }),
      );
    } catch (error) {
      // One space failing must not stop the others: the error is recorded on its row by the use
      // case, and the next run retries it.
      results.push({ spaceKey, claimed: true, error: error.message });
      console.error(JSON.stringify({ component: 'index-spaces', spaceKey, error: error.message }));
    }
  }

  return { spaces: spaceKeys.length, results, durationMs: Date.now() - startedAt };
}
