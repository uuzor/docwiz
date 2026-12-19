import { assertInstant } from '../core/instant.js';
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
 * @property {'added'|'carried'|'removed'|'unflagged'|null} changeKind
 * @property {number|null} changedAtVersion  the analysis that produced the classification
 */

export const DEFAULT_LIST_LIMIT = 200;
export const MAX_LIST_LIMIT = 500;

/** Space search bounds: agents choose a limit, the app keeps it small (Architecture §10.7 hard cap). */
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

/** Relations stored in `annotation_links`. Jira handoff uses `tracked_by` on a `jira_issue`. */
export const LINK_TARGET_TYPES = Object.freeze(['page', 'jira_issue', 'team', 'user']);
export const DEFAULT_LINK_LIMIT = 20;
export const MAX_LINK_LIMIT = 100;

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

  /**
   * Records a cross-product/cross-document link and its `linked` audit event.
   *
   * The link row is the fact the dashboard reads; the event records who pointed the finding at
   * that target and when. The link id is deterministic, so a retry converges on one row and
   * one event instead of duplicating the graph or the audit trail. The target must already
   * exist (for Jira, the issue was created first) — this port never calls an external product.
   *
   * @param {{id: string, annotationId: string, relation: string, targetType: string, targetId: string, actorAccountId: string, at: Date, payload?: object|null}} link
   * @returns {Promise<'inserted'|'existing'>}
   */
  async recordLink(_link) {
    throw new Error('recordLink not implemented');
  }

  /** @returns {Promise<Array<{id: string, annotationId: string, relation: string, targetType: string, targetId: string, createdAt: Date}>>} */
  async listLinks(_annotationId, _options = {}) {
    throw new Error('listLinks not implemented');
  }

  /**
   * Batch form for dashboards/search: one query for the links of every visible finding.
   * @returns {Promise<Array<{id: string, annotationId: string, relation: string, targetType: string, targetId: string, createdAt: Date}>>}
   */
  async listLinksForAnnotations(_annotationIds, _options = {}) {
    throw new Error('listLinksForAnnotations not implemented');
  }

  /** @returns {Promise<Annotation[]>} ordered by severity, then age */
  async listByDocument(_documentId, _options = {}) {
    throw new Error('listByDocument not implemented');
  }

  /**
   * Findings across one space, for the search-findings tool and the dashboard.
   *
   * Only annotations belonging to a document's analyzed version, not superseded, and not
   * on a trashed document — the same "what the reader can see" rules as buildAnnotationView,
   * applied across documents. Each returned annotation carries `documentTitle` and `spaceKey`
   * so callers do not need a document lookup per row.
   *
   * `offset` lets the caller page past candidates on pages the reader cannot open instead of
   * letting a hidden page fill the hard cap and hide readable findings behind it.
   * @returns {Promise<Annotation[]>} ordered by severity, then creation time
   */
  async searchBySpace(_spaceKey, _options = {}) {
    throw new Error('searchBySpace not implemented');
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

  /**
   * Retires an annotation that the new version no longer contains, so there is nothing to point
   * it at. Same projection-then-event order as supersede, and the same rule: nothing is deleted.
   */
  async retire(_id, _details = {}) {
    throw new Error('retire not implemented');
  }

  /** @returns {Promise<Array<{id: string, eventType: string, actorAccountId: string|null, actorKind: string, payload: object|null, createdAt: Date}>>} */
  async listEvents(_annotationId, _options = {}) {
    throw new Error('listEvents not implemented');
  }

  /** @returns {Promise<Record<string, number>>} counts keyed by priority, most severe first */
  async countByPriority(_documentId) {
    throw new Error('countByPriority not implemented');
  }

  /**
   * Space-wide totals for the dashboard, over the same visible rows as searchBySpace.
   *
   * `documentIds`, when supplied, restricts the aggregate to pages the reader was allowed to
   * open. An empty array means "no readable pages" and must produce all-zero totals, not a
   * fallback to unfiltered counts.
   *
   * @returns {Promise<{byPriority: Record<string, number>, byCategory: Record<string, number>, byStatus: Record<string, number>, total: number}>}
   */
  async countBySpace(_spaceKey, _options = {}) {
    throw new Error('countBySpace not implemented');
  }

  /**
   * Documents carrying unresolved findings, worst first: critical, then high, then volume.
   * `documentIds` optionally narrows the rollup to pages the reader can open.
   *
   * @returns {Promise<Array<{documentId: string, documentTitle: string|null, total: number, critical: number, high: number, needsVerification: number}>>}
   */
  async countByDocumentInSpace(_spaceKey, _options = {}) {
    throw new Error('countByDocumentInSpace not implemented');
  }

  /**
   * Findings added, removed or no longer flagged in the version each document is analysed at.
   * This is the changelog the dashboard shows: what the last round of edits did to the findings.
   * `documentIds` optionally narrows it to pages the reader can open.
   *
   * @returns {Promise<Array<{id: string, documentId: string, documentTitle: string|null, spaceKey: string, category: string, priority: string, quoteExcerpt: string, changeKind: string, changedAtVersion: number, status: string}>>}
   */
  async recentDrift(_spaceKey, _options = {}) {
    throw new Error('recentDrift not implemented');
  }
}

export function assertAnnotationRepository(repository) {
  const required = [
    'upsertAnalysis',
    'findById',
    'recordLink',
    'listLinks',
    'listLinksForAnnotations',
    'listByDocument',
    'searchBySpace',
    'recordVerdict',
    'supersede',
    'retire',
    'listEvents',
    'countByPriority',
    'countBySpace',
    'countByDocumentInSpace',
    'recentDrift',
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

export { assertInstant };

export function validateVerdict({ status, actorAccountId, at }) {
  assertOneOf(status, VERDICT_STATUSES, 'verdict status');
  if (!actorAccountId) throw new TypeError('a verdict needs actorAccountId: attribution is the product');
  assertInstant(at, 'verdict at');
  return { status, actorAccountId, at };
}

/** Validation for a link write: attribution and a valid target shape are mandatory. */
export function validateLink(link = {}) {
  const { id, annotationId, relation, targetType, targetId, actorAccountId, at } = link;
  if (!id) throw new TypeError('link.id is required');
  if (!annotationId) throw new TypeError('link.annotationId is required');
  if (!relation || String(relation).trim() === '') throw new TypeError('link.relation is required');
  assertOneOf(targetType, LINK_TARGET_TYPES, 'link targetType');
  if (!targetId || String(targetId).trim() === '') throw new TypeError('link.targetId is required');
  if (!actorAccountId) throw new TypeError('a link needs actorAccountId: attribution is the product');
  assertInstant(at, 'link at');
  return {
    id: String(id),
    annotationId: String(annotationId),
    relation: String(relation).trim(),
    targetType,
    targetId: String(targetId).trim(),
    actorAccountId: String(actorAccountId),
    at,
    payload: link.payload ?? null,
  };
}
