import { EXCLUDED_SPACES_KEY, isSpaceExcluded, parseExcludedSpaces } from '../corpus.js';
import { assertInstant } from '../instant.js';
import { indexDocument } from './index-document.js';

/**
 * The space crawl. One invocation is capped at 900 seconds and the schedule offers no cron, so this
 * is written to be killed: the opaque pagination cursor is saved after every page of results, the
 * run state is saved on the space row, and the next invocation resumes from the cursor.
 *
 * Zero model calls. Indexing a space costs storage and time, never credits — analysis is the stage
 * that spends, and it runs later on the blocks this writes.
 *
 * It is also the only thing that can notice a page is gone. Confluence's deleted and trashed events
 * require `write:confluence-content` (see AGENTS.md), so a read-only app cannot subscribe to them;
 * a page that vanishes from the listing is the only evidence available. That evidence is only
 * trustworthy after a run that saw the whole space, which is what `retireVanishedDocuments` guards.
 */

/** Leaves headroom under the 900 s invocation cap for the final writes. */
export const DEFAULT_BUDGET_MS = 10 * 60 * 1000;

/** A run older than this is dead, not busy: the next invocation may claim the space. */
export const DEFAULT_STALE_AFTER_MS = 30 * 60 * 1000;

export function cursorKey(spaceKey) {
  return `index.cursor:${spaceKey}`;
}

/**
 * Marks documents that the run did not see as `trashed`.
 *
 * Only call this after a run that started from the beginning of the listing and finished without
 * failures. A resumed run has seen only the tail of the space, and retiring everything it did not
 * see would soft-delete most of the space on every long crawl — the worst possible failure, because
 * it is silent and it destroys citations.
 */
export async function retireVanishedDocuments({ spaceKey, seen, documentRepository, now, pageSize = 500 }) {
  assertInstant(now, 'retireVanishedDocuments now');
  let after = '';
  let retired = 0;

  for (;;) {
    const ids = await documentRepository.listDocumentIds(spaceKey, { after, limit: pageSize });
    if (ids.length === 0) break;

    for (const documentId of ids) {
      if (seen.has(documentId)) continue;
      await documentRepository.markTrashed(documentId, { at: now });
      retired += 1;
    }

    if (ids.length < pageSize) break;
    after = ids[ids.length - 1];
  }

  return retired;
}

export async function indexSpace({
  spaceKey,
  source,
  documentRepository,
  corpusRepository,
  spaceRepository,
  configRepository = null,
  now,
  budgetMs = DEFAULT_BUDGET_MS,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
  clock = () => Date.now(),
}) {
  if (!spaceKey) throw new TypeError('indexSpace needs a spaceKey');
  assertInstant(now, 'indexSpace now');

  const excluded = parseExcludedSpaces(await configRepository?.get(EXCLUDED_SPACES_KEY));
  if (isSpaceExcluded(spaceKey, excluded)) {
    return { spaceKey, claimed: false, reason: 'space_excluded', indexed: 0, skipped: 0, failed: 0, complete: false };
  }

  // Resolve the numeric space id when the source can: the claim insert is the only
  // writer of spaces.space_id, and falling back to the key would store a key where
  // an id belongs. Sources without the method (fixtures) keep the old fallback.
  const spaceId = typeof source?.resolveSpaceId === 'function' ? await source.resolveSpaceId(spaceKey) : null;
  const claim = await spaceRepository.claimRun({ spaceKey, spaceId, at: now, staleAfterMs });
  if (!claim.claimed) {
    return { spaceKey, claimed: false, reason: claim.reason, indexed: 0, skipped: 0, failed: 0, complete: false };
  }

  let cursor = configRepository ? await configRepository.get(cursorKey(spaceKey)) : null;
  // A run that starts at the head of the listing can speak for the whole space; one that resumes
  // cannot, and must not retire anything (see retireVanishedDocuments).
  const startedFromBeginning = !cursor;
  const seen = new Set();
  const counts = { indexed: 0, skipped: 0, failed: 0, blocks: 0, links: 0 };
  const failures = [];
  const startedAt = clock();
  let complete = false;

  try {
    while (clock() - startedAt < budgetMs) {
      const page = await source.listDocuments(spaceKey, cursor);
      const items = page?.items ?? [];
      if (items.length === 0) {
        complete = page?.nextCursor === null || page?.nextCursor === undefined;
        break;
      }

      for (const ref of items) {
        seen.add(ref.documentId);
        try {
          const result = await indexDocument({ ref, source, documentRepository, corpusRepository, now });
          if (result.skipped) counts.skipped += 1;
          else counts.indexed += 1;
          counts.blocks += result.blocks;
          counts.links += result.links;
        } catch (error) {
          // One unreadable page must not end the crawl. It is reported, and the cursor moves past
          // it, so a page that always fails cannot trap the run in a loop.
          counts.failed += 1;
          failures.push({ documentId: ref.documentId, error: error.message });
        }
      }

      cursor = page?.nextCursor ?? null;
      if (configRepository) await configRepository.set(cursorKey(spaceKey), cursor ?? '', now);
      await spaceRepository.progress({
        spaceKey,
        documentsIndexed: claim.documentsIndexed + counts.indexed,
        at: now,
      });

      if (!cursor) {
        complete = true;
        break;
      }
    }
  } catch (error) {
    await spaceRepository.finish({ spaceKey, at: now, state: 'failed', error: error.message.slice(0, 64) });
    throw error;
  }

  // Reaching the end of the listing with failed pages is a partial run, not a complete one: the
  // cursor is cleared so the next invocation walks the space again and retries them. That re-walk
  // is nearly free, because an unchanged page is skipped by its version.
  const finished = complete && failures.length === 0;

  await spaceRepository.finish({
    spaceKey,
    at: now,
    state: finished ? 'complete' : 'partial',
    error: failures.length > 0 ? `${failures.length} page(s) failed` : null,
  });

  if (finished && configRepository) await configRepository.set(cursorKey(spaceKey), '', now);

  let retired = 0;
  // An empty listing is not evidence of an empty space: it is also what a broken or unauthorised
  // listing looks like, and acting on it would soft-delete every citation in the space. Retirement
  // needs at least one page seen to prove the listing works.
  if (finished && startedFromBeginning && seen.size > 0) {
    retired = await retireVanishedDocuments({ spaceKey, seen, documentRepository, now });
  }

  // `documents_indexed` is what the admin screen shows, so it has to be the number of pages the
  // corpus actually holds — not a running total that grows with every run and counts retired pages.
  if (finished) {
    const byState = await documentRepository.countByState(spaceKey);
    await spaceRepository.progress({
      spaceKey,
      documentsIndexed: (byState.indexed ?? 0) + (byState.stale ?? 0),
      at: now,
    });
  }

  return {
    spaceKey,
    claimed: true,
    resumed: claim.resumed,
    indexed: counts.indexed,
    skipped: counts.skipped,
    failed: counts.failed,
    blocks: counts.blocks,
    links: counts.links,
    // Reaching the end of the listing is not completeness if pages failed: the caller is told the
    // index is still missing something.
    complete: finished,
    cursor,
    // Pages that vanished from the listing and were marked trashed by this run.
    retired,
    failures: failures.slice(0, 5),
  };
}
