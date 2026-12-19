import { readDailyTokenBudget } from '../analysis-settings.js';
import { budgetDecision } from '../budget.js';
import { EXCLUDED_SPACES_KEY, isSpaceExcluded, parseExcludedSpaces } from '../corpus.js';
import { analysisJobId, indexJobId } from '../ids.js';
import { parsePageEvent } from '../page-event.js';

/**
 * Turns one product event into at most one queued analysis. Everything here is a decision about
 * whether to spend a model call, so it runs before the queue and never inside it.
 *
 * Order matters: claim the job before reading the document, because the claim is the only
 * atomic step. Two concurrent deliveries both pass a version check; only one passes the insert.
 */
export async function enqueueAnalysis(
  event,
  { queue, documentRepository, jobRepository, configRepository, llmUsageRepository = null },
) {
  const parsed = parsePageEvent(event);
  if (!parsed.ok) return { queued: false, reason: parsed.reason };

  const excluded = parseExcludedSpaces(await configRepository.get(EXCLUDED_SPACES_KEY));
  if (isSpaceExcluded(parsed.spaceKey, excluded)) {
    return { queued: false, reason: 'space_excluded', spaceKey: parsed.spaceKey };
  }

  // The budget gate decides how much work to queue, not whether the page is seen:
  // indexing costs no credits, so an over-budget space still gets its corpus refreshed
  // through an index-only job, and only the model call is deferred. The sum is only
  // read when a budget is actually configured, so the common unconfigured path costs
  // no ledger query. The manual macro path does not come through here and is not
  // gated (see core/budget.js). A spaceless event cannot attribute spend to any
  // space, so it fails open like a malformed budget value: verified payloads always
  // carry space.key, and refusing the event would lose it to a sum query that has
  // no space to sum for.
  let budgetRefusal = null;
  if (llmUsageRepository && parsed.spaceKey) {
    const budgetTokens = await readDailyTokenBudget({ configRepository, spaceKey: parsed.spaceKey });
    if (budgetTokens !== null) {
      const usedTokens = await llmUsageRepository.sumTokensForSpaceOnDay(parsed.spaceKey, { dayStart: parsed.at });
      const decision = budgetDecision({ usedTokens, budgetTokens });
      if (!decision.allowed) budgetRefusal = decision;
    }
  }
  const indexOnly = budgetRefusal !== null;

  // Index-only work claims its own job id namespace: satisfying a version's claim
  // with a corpus refresh must not burn that version's analysis claim.
  const jobId = indexOnly
    ? indexJobId({ documentId: parsed.documentId, versionNumber: parsed.versionNumber })
    : analysisJobId({ documentId: parsed.documentId, versionNumber: parsed.versionNumber });
  const claimed = await jobRepository.claim({
    jobId,
    kind: indexOnly ? 'index' : 'analysis',
    documentId: parsed.documentId,
    requestedBy: parsed.requestedBy,
    at: parsed.at,
  });
  if (!claimed) return { queued: false, reason: 'duplicate', jobId };

  const document = await documentRepository.findById(parsed.documentId);

  // The page moved past what was indexed, so its blocks are now describing old text. Marking it
  // here costs one write and lets the hourly crawl know what to pick up; without this the state
  // would only ever be written by the crawl and `stale` would never appear.
  if (document?.indexState === 'indexed' && parsed.versionNumber > document.currentVersion) {
    await documentRepository.markStale(parsed.documentId, { version: parsed.versionNumber, at: parsed.at });
  }

  // An event can arrive for a version we already analyzed — a page restored, or a delivery that
  // overtook a manual run. The job is closed as skipped rather than left queued forever.
  // Index-only jobs skip this check: refreshing the corpus is the point, analysed or not.
  if (!indexOnly && document?.analyzedVersion !== null && document?.analyzedVersion >= parsed.versionNumber) {
    await jobRepository.finish(jobId, 'skipped', parsed.at, null);
    return { queued: false, reason: 'already_analyzed', jobId };
  }

  try {
    await queue.push({
      body: {
        documentId: parsed.documentId,
        requestedAt: parsed.at.toISOString(),
        requestedBy: parsed.requestedBy,
        jobId,
        ...(indexOnly ? { indexOnly: true } : {}),
      },
    });
  } catch (error) {
    // A claimed job that never reached the queue must not stay `queued`, or the dedupe would
    // swallow every later event for this version.
    await jobRepository.finish(jobId, 'failed', parsed.at, 'ENQUEUE_FAILED');
    throw error;
  }

  return {
    queued: true,
    jobId,
    documentId: parsed.documentId,
    version: parsed.versionNumber,
    ...(indexOnly
      ? {
          indexOnly: true,
          reason: 'budget_exceeded',
          usedTokens: budgetRefusal.usedTokens,
          budgetTokens: budgetRefusal.budgetTokens,
        }
      : {}),
  };
}
