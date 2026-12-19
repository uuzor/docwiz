import { assertInstant } from '../instant.js';

/**
 * Explicitly asks for one page to be analysed. This is the manual path — the macro's
 * button and the request-analysis Rovo action — so it deliberately does not consult the
 * corpus exclusions or the daily token budget (see core/budget.js): a user naming one page
 * has asked for it. It also never calls the model: it only stamps the instant once and
 * pushes to the analysis queue, because a resolver has 25 seconds and an action 55.
 *
 * `requestedAt` is stamped by the caller and carried in the body; a Forge retry of the
 * consumer reuses it, so a retried run rewrites the same events instead of a second audit
 * trail.
 *
 * The caller's access to the page is re-checked with `canReadDocument` before queueing: a
 * user must not be able to make the app fetch and analyse a page they cannot open. A denied
 * or failed check throws an error with code `NOT_AUTHORIZED`.
 */
export async function requestAnalysis({ documentId, queue, now, requestedBy = null, canReadDocument }) {
  if (!documentId) throw new TypeError('requestAnalysis needs a documentId');
  assertInstant(now, 'requestAnalysis now');
  if (!queue || typeof queue.push !== 'function') throw new TypeError('requestAnalysis needs a queue');
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('requestAnalysis needs canReadDocument: a write path must be authorised');
  }

  const id = String(documentId);
  let allowed = false;
  try {
    allowed = Boolean(await canReadDocument(id));
  } catch {
    allowed = false;
  }
  if (!allowed) {
    const error = new Error('Not authorized to request analysis for this page');
    error.code = 'NOT_AUTHORIZED';
    throw error;
  }

  await queue.push({
    body: {
      documentId: id,
      requestedAt: now.toISOString(),
      requestedBy: requestedBy ? String(requestedBy) : null,
    },
  });

  return { queued: true, documentId: id };
}
