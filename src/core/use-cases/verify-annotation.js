import { assertInstant } from '../instant.js';
import { VERDICT_STATUSES, assertOneOf } from '../taxonomy.js';

/**
 * Records a human verdict on one finding — verified, rejected or resolved. This is the one
 * mutation finding the Rovo action and the macro's verify button share.
 *
 * A verdict is an append-only event: the repository writes annotation_events first and then
 * projects the status column, so the audit trail (who, when) survives a lost status write.
 * The caller supplies the actor from trusted context (Forge function context or resolver
 * context), never from model input, and the instant once per invocation so a retry derives
 * the same event id. There is no delete: re-analysis supersedes or retires machine
 * annotations, but a human verdict is history and is never erased.
 *
 * Before writing, the reader's access to the finding's page is re-checked with
 * `canReadDocument` — a user may not rule on a finding from a page they cannot open. A
 * denied or failed check throws an error with code `NOT_AUTHORIZED`; the callers turn that
 * into a plain refusal without leaking the page or finding details.
 */
export async function verifyAnnotation({
  annotationId,
  status,
  actorAccountId,
  at,
  note = null,
  annotationRepository,
  canReadDocument,
}) {
  if (!annotationId) throw new TypeError('verifyAnnotation needs an annotationId');
  assertInstant(at, 'verifyAnnotation at');
  assertOneOf(status, VERDICT_STATUSES, 'verdict status');
  if (!actorAccountId) throw new TypeError('verifyAnnotation needs actorAccountId: attribution is the product');
  if (!annotationRepository) throw new TypeError('verifyAnnotation needs an annotationRepository');
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('verifyAnnotation needs canReadDocument: a write path must be authorised');
  }

  const id = String(annotationId);
  const existing = await annotationRepository.findById(id);
  if (!existing) throw new Error(`Cannot record a verdict for unknown annotation ${id}`);

  let allowed = false;
  try {
    allowed = Boolean(await canReadDocument(existing.documentId));
  } catch {
    allowed = false;
  }
  if (!allowed) {
    const error = new Error('Not authorized to record a verdict for this finding');
    error.code = 'NOT_AUTHORIZED';
    throw error;
  }

  const actor = String(actorAccountId);
  const outcome = await annotationRepository.recordVerdict(id, { status, actorAccountId: actor, at, note });

  return { ok: true, outcome, annotationId: id, status, actorAccountId: actor, at: at.toISOString() };
}
