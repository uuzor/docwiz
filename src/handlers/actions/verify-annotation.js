import { VERDICT_STATUSES } from '../../core/taxonomy.js';
import { verifyAnnotation } from '../../core/use-cases/verify-annotation.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';

/**
 * Rovo action: verify, reject or resolve one docwiz finding.
 *
 * The verb is UPDATE and the actor comes from the Forge function context (context.principal),
 * never from the model-supplied payload — an agent can propose which finding and which
 * verdict, not who is casting it. The backend is the same append-only recordVerdict the macro
 * button uses; there is no delete path and no way to author arbitrary annotations. This
 * action is intentionally left out of the MCP tool list: external tools stay read-only until
 * the permission story is finished.
 */
export async function handler(payload = {}, context = {}) {
  const canReadDocument = createCanReadDocument();
  const annotationId = String(payload?.annotationId ?? '').trim();
  const status = String(payload?.verdict ?? payload?.status ?? '')
    .trim()
    .toLowerCase();
  const actorAccountId = context?.principal?.accountId ?? context?.accountId ?? null;

  if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };
  if (!VERDICT_STATUSES.includes(status)) return { ok: false, reason: 'invalid_verdict', status };
  if (!actorAccountId) return { ok: false, reason: 'no_actor' };

  try {
    return await verifyAnnotation({
      annotationId,
      status,
      actorAccountId: String(actorAccountId),
      at: new Date(),
      note: payload?.note ? String(payload.note).slice(0, 1024) : null,
      annotationRepository: new SqlAnnotationRepository(),
      canReadDocument,
    });
  } catch (error) {
    if (error?.code === 'NOT_AUTHORIZED') return { ok: false, reason: 'not_authorized' };
    // Bad annotation ids and storage failures are answered, not thrown, so Rovo can tell the
    // user what happened instead of surfacing a bare function error.
    return { ok: false, reason: 'verdict_failed', message: error?.message ?? String(error) };
  }
}
