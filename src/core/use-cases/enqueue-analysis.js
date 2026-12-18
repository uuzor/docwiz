import { EXCLUDED_SPACES_KEY, isSpaceExcluded, parseExcludedSpaces } from '../corpus.js';
import { analysisJobId } from '../ids.js';
import { parsePageEvent } from '../page-event.js';

/**
 * Turns one product event into at most one queued analysis. Everything here is a decision about
 * whether to spend a model call, so it runs before the queue and never inside it.
 *
 * Order matters: claim the job before reading the document, because the claim is the only
 * atomic step. Two concurrent deliveries both pass a version check; only one passes the insert.
 */
export async function enqueueAnalysis(event, { queue, documentRepository, jobRepository, configRepository }) {
  const parsed = parsePageEvent(event);
  if (!parsed.ok) return { queued: false, reason: parsed.reason };

  const excluded = parseExcludedSpaces(await configRepository.get(EXCLUDED_SPACES_KEY));
  if (isSpaceExcluded(parsed.spaceKey, excluded)) {
    return { queued: false, reason: 'space_excluded', spaceKey: parsed.spaceKey };
  }

  const jobId = analysisJobId({ documentId: parsed.documentId, versionNumber: parsed.versionNumber });
  const claimed = await jobRepository.claim({
    jobId,
    kind: 'analysis',
    documentId: parsed.documentId,
    requestedBy: parsed.requestedBy,
    at: parsed.at,
  });
  if (!claimed) return { queued: false, reason: 'duplicate', jobId };

  // An event can arrive for a version we already analyzed — a page restored, or a delivery that
  // overtook a manual run. The job is closed as skipped rather than left queued forever.
  const document = await documentRepository.findById(parsed.documentId);
  if (document?.analyzedVersion !== null && document?.analyzedVersion >= parsed.versionNumber) {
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
      },
    });
  } catch (error) {
    // A claimed job that never reached the queue must not stay `queued`, or the dedupe would
    // swallow every later event for this version.
    await jobRepository.finish(jobId, 'failed', parsed.at, 'ENQUEUE_FAILED');
    throw error;
  }

  return { queued: true, jobId, documentId: parsed.documentId, version: parsed.versionNumber };
}
