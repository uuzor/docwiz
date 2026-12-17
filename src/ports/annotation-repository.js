import {
  ANCHOR_TYPES,
  ANNOTATION_STATUSES,
  PRIORITIES,
  VERDICT_STATUSES,
  assertOneOf,
  priorityRank,
} from '../core/taxonomy.js';

/**
 * Persistence contract for annotations. The core owns the rules; this port exists so the
 * analyzer can be tested without a database and so the SQL quirks stay in infrastructure.
 *
 * @typedef {Object} Annotation
 * @property {string} id
 * @property {string} documentId
 * @property {number} versionNumber
 * @property {string} category
 * @property {'critical'|'high'|'medium'|'low'} priority
 * @property {'inferred'|'needs_verification'|'verified'|'rejected'|'resolved'|'superseded'} status
 * @property {number|null} confidence
 * @property {'page-xhtml'|'docx-paragraph'|'pdf-text-offset'} anchorType
 * @property {string|null} blockId
 * @property {number|null} spanStart
 * @property {number|null} spanEnd
 * @property {string} quoteHash
 * @property {string} quoteExcerpt     truncated to 280 characters on write
 * @property {string|null} authorAccountId
 * @property {string} authorSource
 * @property {Date} createdAt
 * @property {string|null} supersededBy
 */

export const DEFAULT_LIST_LIMIT = 200;
export const MAX_LIST_LIMIT = 500;

export class AnnotationRepository {
  /**
   * Writes an analysis result. Repeated calls with the same annotation converge: the analysis
   * fields are refreshed, human-owned fields (status, superseded_by, created_at) are preserved.
   * @returns {Promise<'inserted'|'updated'>}
   */
  async upsertAnalysis(_annotation) {
    throw new Error('upsertAnalysis not implemented');
  }

  /** @returns {Promise<Annotation|null>} */
  async findById(_id) {
    throw new Error('findById not implemented');
  }

  /** @returns {Promise<Annotation[]>} ordered by severity, then age */
  async listByDocument(_documentId, _options = {}) {
    throw new Error('listByDocument not implemented');
  }

  /**
   * Records a human verdict. The event row is written first because the verdict is the event;
   * the `status` column is a projection that can be rebuilt if the second write is lost.
   * `at` is mandatory: pass the instant of the click once, then reuse it on every retry.
   * @returns {Promise<'changed'|'unchanged'>}
   */
  async recordVerdict(_id, _verdict) {
    throw new Error('recordVerdict not implemented');
  }

  /** Points an old annotation at its replacement. Never deletes a verdict. */
  async supersede(_previousId, _nextId, _details = {}) {
    throw new Error('supersede not implemented');
  }

  /** @returns {Promise<Array<{id: string, eventType: string, actorAccountId: string|null, actorKind: string, payload: object|null, createdAt: Date}>>} */
  async listEvents(_annotationId, _options = {}) {
    throw new Error('listEvents not implemented');
  }

  /** @returns {Promise<Record<string, number>>} counts keyed by priority, most severe first */
  async countByPriority(_documentId) {
    throw new Error('countByPriority not implemented');
  }
}

export function assertAnnotationRepository(repository) {
  const required = [
    'upsertAnalysis',
    'findById',
    'listByDocument',
    'recordVerdict',
    'supersede',
    'listEvents',
    'countByPriority',
  ];
  const missing = required.filter((method) => typeof repository?.[method] !== 'function');
  if (missing.length > 0) {
    throw new TypeError(`AnnotationRepository is missing: ${missing.join(', ')}`);
  }
  return repository;
}

/** Validation lives at the boundary so a bad enum never reaches the database. */
export function validateAnnotation(annotation) {
  if (!annotation?.id) throw new TypeError('annotation.id is required');
  if (!annotation.documentId) throw new TypeError('annotation.documentId is required');
  if (!annotation.quoteHash) throw new TypeError('annotation.quoteHash is required');
  if (!annotation.category) throw new TypeError('annotation.category is required');

  assertOneOf(annotation.priority, PRIORITIES, 'priority');
  assertOneOf(annotation.status ?? 'inferred', ANNOTATION_STATUSES, 'status');
  assertOneOf(annotation.anchorType, ANCHOR_TYPES, 'anchorType');

  return { ...annotation, priorityRank: priorityRank(annotation.priority) };
}

/**
 * The instant is required, not defaulted: event ids derive from it, so a caller that lets the
 * clock pick a new value on retry would write a second event for one human action.
 */
export function assertInstant(value, label) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError(`${label} must be an explicit Date so retries stay idempotent`);
  }
  return value;
}

export function validateVerdict({ status, actorAccountId, at }) {
  assertOneOf(status, VERDICT_STATUSES, 'verdict status');
  if (!actorAccountId) throw new TypeError('a verdict needs actorAccountId: attribution is the product');
  assertInstant(at, 'verdict at');
  return { status, actorAccountId, at };
}
