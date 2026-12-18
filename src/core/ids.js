import { createHash } from 'node:crypto';

/**
 * Deterministic ids (UUID v5 style) so a retried write converges instead of duplicating.
 * Forge SQL can time out after the write has committed, which makes "the same input must
 * produce the same id" a correctness requirement, not a nicety.
 */

function uuidFromSeed(seed) {
  const bytes = Buffer.from(createHash('sha1').update(seed).digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * One annotation per (document, version, category, quote, span). A new document version
 * therefore produces new annotations, which is what lets re-analysis supersede the old ones
 * instead of overwriting a human verdict.
 */
export function annotationId({ documentId, versionNumber, category, quoteHash, spanStart }) {
  if (!documentId || !category || !quoteHash) {
    throw new TypeError('annotationId needs documentId, category and quoteHash');
  }
  return uuidFromSeed(
    ['docwiz:annotation:v1', documentId, versionNumber ?? 0, category, quoteHash, spanStart ?? ''].join('|'),
  );
}

/** Same verdict, same instant, same id — so a retry never doubles the audit trail. */
export function annotationEventId({ annotationId: id, eventType, actorAccountId = '', at }) {
  if (!id || !eventType) throw new TypeError('annotationEventId needs annotationId and eventType');
  const stamp = at instanceof Date ? at.toISOString() : String(at ?? '');
  return uuidFromSeed(['docwiz:annotation-event:v1', id, eventType, actorAccountId, stamp].join('|'));
}

/**
 * One job per (document, version). The primary key is the dedupe: two deliveries of the same
 * event race to insert, one wins, and the loser never reaches the model.
 */
export function analysisJobId({ documentId, versionNumber }) {
  if (!documentId || !Number.isInteger(versionNumber)) {
    throw new TypeError('analysisJobId needs documentId and an integer versionNumber');
  }
  return uuidFromSeed(['docwiz:analysis-job:v1', documentId, versionNumber].join('|'));
}

/**
 * One link per (document, version, target). A retried index therefore rewrites the same row instead
 * of adding a second edge to the graph.
 */
export function documentLinkId({ documentId, versionNumber, targetDocumentId = null, targetTitle = null }) {
  if (!documentId) throw new TypeError('documentLinkId needs a documentId');
  const target = targetDocumentId ? `id:${targetDocumentId}` : `title:${String(targetTitle ?? '').toLowerCase()}`;
  return uuidFromSeed(['docwiz:document-link:v1', documentId, versionNumber ?? 0, target].join('|'));
}

/**
 * One ledger row per logical model call. The anchor is the job when there is one
 * (the job id already encodes document + version and is stable across consumer
 * retries), otherwise the request instant stamped once by the resolver — either
 * way a retry of the same call rewrites the same row instead of double-counting it.
 */
export function llmUsageId({ documentId, versionNumber = null, jobId = null, requestedAt }) {
  if (!documentId) throw new TypeError('llmUsageId needs a documentId');
  const stamp = requestedAt instanceof Date ? requestedAt.toISOString() : String(requestedAt ?? '');
  const anchor = jobId ? `job:${jobId}` : `req:${stamp}`;
  return uuidFromSeed(['docwiz:llm-usage:v1', documentId, versionNumber ?? 0, anchor].join('|'));
}
