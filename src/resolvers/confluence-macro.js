import { Queue } from '@forge/events';
import Resolver from '@forge/resolver';

import { VERDICT_STATUSES } from '../core/taxonomy.js';
import { readAnnotationView } from '../core/use-cases/read-annotation-view.js';
import { SqlAnnotationRepository } from '../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../infrastructure/storage/sql/repositories/document-repository.js';

/**
 * Resolvers are the 25-second boundary: they read from SQL and enqueue work. They never call a
 * model, because a model call can outlive the invocation and Forge would kill it mid-flight.
 */
const resolver = new Resolver();

resolver.define('getAnnotations', async (request) => {
  const documentId = contentIdOf(request);
  if (!documentId) return readAnnotationView({ documentId: null });

  const documents = new SqlDocumentRepository();
  const annotations = new SqlAnnotationRepository();

  return readAnnotationView({ documentId, documentRepository: documents, annotationRepository: annotations });
});

resolver.define('requestAnalysis', async (request) => {
  const documentId = contentIdOf(request);
  if (!documentId) return { queued: false, reason: 'this macro is not attached to a page' };

  // The instant is stamped here, once. The consumer reuses it on every retry, so a retried job
  // writes the same supersession events instead of a second audit trail.
  //
  // This manual path deliberately bypasses the enqueueAnalysis gates — excluded spaces
  // and the daily token budget — because a user clicking Analyze asked for this page.
  // The spend is still ledgered by the consumer, so it counts against the space budget
  // for the next automatic call. See core/budget.js.
  await new Queue({ key: 'analysis' }).push({
    body: {
      documentId,
      requestedAt: new Date().toISOString(),
      requestedBy: request?.context?.accountId ?? null,
    },
  });

  return { queued: true, documentId };
});

/**
 * Records a human verdict on one finding. The repository writes the event before projecting
 * the status, so the audit trail (who, when) survives even if the status write is lost.
 *
 * The actor is taken from the resolver context, never from the payload: identity supplied by
 * the client is not identity. The instant is stamped once here per click invocation, because
 * the verdict event id is derived from (annotation, status, actor, instant) — a Forge retry
 * of this same invocation reuses it instead of duplicating the audit row.
 */
resolver.define('verifyAnnotation', async (request) => {
  const annotationId = String(request?.payload?.annotationId ?? '');
  const status = String(request?.payload?.status ?? '');
  const actorAccountId = request?.context?.accountId ? String(request.context.accountId) : null;

  // Bad input is answered, not thrown: the macro renders the reason next to the finding
  // instead of replacing the whole list with a resolver error.
  if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };
  if (!VERDICT_STATUSES.includes(status)) return { ok: false, reason: 'invalid_verdict', status };
  if (!actorAccountId) return { ok: false, reason: 'no_actor' };

  const at = new Date();
  const outcome = await new SqlAnnotationRepository().recordVerdict(annotationId, { status, actorAccountId, at });
  return { ok: true, outcome, annotationId, status, actorAccountId, at: at.toISOString() };
});

function contentIdOf(request) {
  return String(request?.context?.extension?.content?.id ?? '');
}

export const handler = resolver.getDefinitions();
