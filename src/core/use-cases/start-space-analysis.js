import { readDailyTokenBudget } from '../analysis-settings.js';
import { EXCLUDED_SPACES_KEY, INDEX_SPACES_KEY, isSpaceExcluded, parseExcludedSpaces, parseIndexedSpaces } from '../corpus.js';
import { analysisJobId } from '../ids.js';
import { assertInstant } from '../instant.js';

/**
 * Queues model analysis for pages that have never been analysed or were edited since their last
 * analysis. This is the one-click counterpart to a corpus crawl: the crawl is free and never calls
 * the model, so an existing space would otherwise stay empty until every page was edited or
 * opened individually.
 *
 * The action is explicit (the admin presses Analyze), respects exclusions and the space
 * selection, and uses the deterministic job id per (document, version) so repeated clicks cannot
 * queue the same page twice. When a daily token budget is configured, pages are queued only while
 * a conservative estimate fits in what remains today; actual spend is still recorded per call by
 * the analysis consumer.
 */

export const MAX_ANALYSIS_PAGES_PER_RUN = 100;
/** Conservative completion allowance on top of the stored input-token estimate. */
export const ESTIMATED_OUTPUT_TOKENS = 1500;

export function estimateAnalysisTokens(document = {}) {
  const input = Number.isFinite(document.tokenEstimate) && document.tokenEstimate > 0
    ? Math.ceil(document.tokenEstimate)
    : 2000;
  return Math.max(1000, input + ESTIMATED_OUTPUT_TOKENS);
}

export async function startSpaceAnalysis({
  spaceKey,
  documentRepository,
  jobRepository,
  configRepository,
  llmUsageRepository = null,
  queue,
  now = new Date(),
  requestedBy = null,
}) {
  if (!spaceKey) return { queued: false, reason: 'no_space_key' };
  assertInstant(now, 'startSpaceAnalysis now');
  if (!documentRepository) throw new TypeError('startSpaceAnalysis needs a documentRepository');
  if (!jobRepository) throw new TypeError('startSpaceAnalysis needs a jobRepository');
  if (!configRepository) throw new TypeError('startSpaceAnalysis needs a configRepository');
  if (!queue || typeof queue.push !== 'function') throw new TypeError('startSpaceAnalysis needs a queue');

  const key = String(spaceKey);
  const excluded = parseExcludedSpaces(await configRepository.get(EXCLUDED_SPACES_KEY));
  if (isSpaceExcluded(key, excluded)) {
    return { queued: false, reason: 'space_excluded', spaceKey: key };
  }

  const selected = parseIndexedSpaces(await configRepository.get(INDEX_SPACES_KEY));
  if (!selected.some((entry) => entry.toLowerCase() === key.toLowerCase())) {
    return { queued: false, reason: 'not_selected', spaceKey: key };
  }

  const documents = await documentRepository.listBySpace(key, { limit: 500 });
  const candidates = documents
    .filter(
      (document) =>
        document.indexState !== 'trashed' &&
        Number.isInteger(document.currentVersion) &&
        (document.analyzedVersion === null ||
          document.analyzedVersion === undefined ||
          document.currentVersion > document.analyzedVersion),
    )
    .slice(0, MAX_ANALYSIS_PAGES_PER_RUN);

  if (candidates.length === 0) {
    return {
      queued: false,
      reason: 'nothing_to_analyze',
      spaceKey: key,
      count: 0,
      candidates: 0,
      skippedQueued: 0,
      skippedBudget: 0,
    };
  }

  const budgetTokens = await readDailyTokenBudget({ configRepository, spaceKey: key });
  let remainingTokens = null;
  if (budgetTokens !== null) {
    if (!llmUsageRepository || typeof llmUsageRepository.sumTokensForSpaceOnDay !== 'function') {
      throw new TypeError('startSpaceAnalysis needs llmUsageRepository when a token budget is configured');
    }
    const usedTokens = await llmUsageRepository.sumTokensForSpaceOnDay(key, { dayStart: now });
    remainingTokens = Math.max(0, budgetTokens - usedTokens);
  }

  const actor = requestedBy ? String(requestedBy) : null;
  let count = 0;
  let skippedQueued = 0;
  let skippedBudget = 0;
  let estimatedTokens = 0;

  for (const document of candidates) {
    const estimate = estimateAnalysisTokens(document);
    if (remainingTokens !== null && estimate > remainingTokens) {
      skippedBudget += 1;
      continue;
    }

    const jobId = analysisJobId({
      documentId: document.documentId,
      versionNumber: document.currentVersion,
    });
    const claimed = await jobRepository.claim({
      jobId,
      kind: 'analysis',
      documentId: document.documentId,
      requestedBy: actor,
      at: now,
    });
    if (!claimed) {
      skippedQueued += 1;
      continue;
    }

    try {
      await queue.push({
        body: {
          documentId: document.documentId,
          requestedAt: now.toISOString(),
          requestedBy: actor,
          jobId,
        },
      });
    } catch (error) {
      await jobRepository.finish(jobId, 'failed', now, 'ENQUEUE_FAILED');
      throw error;
    }

    count += 1;
    estimatedTokens += estimate;
    if (remainingTokens !== null) remainingTokens -= estimate;
  }

  const reason =
    count > 0
      ? null
      : skippedBudget > 0
        ? 'budget_exceeded'
        : skippedQueued > 0
          ? 'already_queued'
          : 'nothing_to_analyze';

  return {
    queued: count > 0,
    reason,
    spaceKey: key,
    count,
    candidates: candidates.length,
    skippedQueued,
    skippedBudget,
    estimatedTokens,
    budgetTokens,
    remainingTokens,
  };
}
