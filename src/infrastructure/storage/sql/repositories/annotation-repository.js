import { sql as defaultSql } from '@forge/sql';

import { annotationEventId } from '../../../../core/ids.js';
import { MAX_QUOTE_EXCERPT, priorityRank } from '../../../../core/taxonomy.js';
import {
  AnnotationRepository,
  DEFAULT_LIST_LIMIT,
  MAX_LIST_LIMIT,
  assertInstant,
  validateAnnotation,
  validateVerdict,
} from '../../../../ports/annotation-repository.js';
import { formatDbTimestamp, isDuplicateKeyError, parseDbTimestamp, toInteger } from '../mappers.js';

/**
 * Two rules from Architecture §5.4 shape every statement here:
 * a timed-out write may still have committed (so writes must converge), and there are no
 * transactions (so each row is written independently and ordered for the least-bad failure).
 */

const COLUMNS = [
  'id',
  'document_id',
  'version_number',
  'category',
  'priority',
  'priority_rank',
  'status',
  'confidence',
  'anchor_type',
  'block_id',
  'span_start',
  'span_end',
  'quote_hash',
  'quote_excerpt',
  'author_account_id',
  'author_source',
  'created_at',
  'superseded_by',
];

/** Analysis-owned columns. `status`, `superseded_by` and `created_at` belong to humans. */
const ANALYSIS_COLUMNS = [
  'version_number',
  'category',
  'priority',
  'priority_rank',
  'confidence',
  'anchor_type',
  'block_id',
  'span_start',
  'span_end',
  'quote_hash',
  'quote_excerpt',
  'author_account_id',
  'author_source',
];

const COLUMN_LIST = COLUMNS.join(', ');
const PLACEHOLDERS = COLUMNS.map(() => '?').join(', ');

export const INSERT_ANNOTATION = `INSERT INTO annotations (${COLUMN_LIST}) VALUES (${PLACEHOLDERS})`;

export const UPDATE_ANALYSIS = `UPDATE annotations SET ${ANALYSIS_COLUMNS.map((column) => `${column} = ?`).join(
  ', ',
)} WHERE id = ?`;

export const SELECT_ANNOTATION = `SELECT ${COLUMN_LIST} FROM annotations WHERE id = ?`;

export const SELECT_BY_DOCUMENT = `SELECT ${COLUMN_LIST} FROM annotations WHERE document_id = ? ORDER BY priority_rank, created_at LIMIT ?`;

export const SELECT_BY_DOCUMENT_STATUS = `SELECT ${COLUMN_LIST} FROM annotations WHERE document_id = ? AND status = ? ORDER BY priority_rank, created_at LIMIT ?`;

export const INSERT_EVENT = `INSERT INTO annotation_events (id, annotation_id, event_type, actor_account_id, actor_kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`;

export const SET_STATUS = `UPDATE annotations SET status = ? WHERE id = ? AND status <> ?`;

export const SET_SUPERSEDED = `UPDATE annotations SET status = ?, superseded_by = ? WHERE id = ?`;

export const SELECT_EVENTS = `SELECT id, event_type, actor_account_id, actor_kind, payload_json, created_at FROM annotation_events WHERE annotation_id = ? ORDER BY created_at LIMIT ?`;

export const COUNT_BY_PRIORITY = `SELECT priority, COUNT(*) AS total FROM annotations WHERE document_id = ? GROUP BY priority`;

function clampLimit(limit) {
  return Math.min(Math.max(Number(limit) || DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
}

export function toAnnotation(row) {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: Number(row.version_number),
    category: row.category,
    priority: row.priority,
    priorityRank: Number(row.priority_rank),
    status: row.status,
    confidence: toInteger(row.confidence),
    anchorType: row.anchor_type,
    blockId: row.block_id ?? null,
    spanStart: toInteger(row.span_start),
    spanEnd: toInteger(row.span_end),
    quoteHash: row.quote_hash,
    quoteExcerpt: row.quote_excerpt,
    authorAccountId: row.author_account_id ?? null,
    authorSource: row.author_source,
    createdAt: parseDbTimestamp(row.created_at),
    supersededBy: row.superseded_by ?? null,
  };
}

export function toRow(annotation) {
  return {
    id: annotation.id,
    document_id: annotation.documentId,
    version_number: annotation.versionNumber ?? 0,
    category: annotation.category,
    priority: annotation.priority,
    priority_rank: priorityRank(annotation.priority),
    status: annotation.status ?? 'inferred',
    confidence: annotation.confidence ?? null,
    anchor_type: annotation.anchorType,
    block_id: annotation.blockId ?? null,
    span_start: annotation.spanStart ?? null,
    span_end: annotation.spanEnd ?? null,
    quote_hash: annotation.quoteHash,
    quote_excerpt: String(annotation.quoteExcerpt ?? '').slice(0, MAX_QUOTE_EXCERPT),
    author_account_id: annotation.authorAccountId ?? null,
    author_source: annotation.authorSource,
    created_at: formatDbTimestamp(annotation.createdAt ?? new Date()),
    superseded_by: annotation.supersededBy ?? null,
  };
}

export class SqlAnnotationRepository extends AnnotationRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async execute(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    const rows = result?.rows;
    if (Array.isArray(rows)) return { affectedRows: rows.length };
    return { affectedRows: Number(rows?.affectedRows ?? 0) };
  }

  async select(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    const rows = result?.rows;
    return Array.isArray(rows) ? rows : [];
  }

  async appendEvent({ id, annotationId, eventType, actorAccountId = null, actorKind, payload = null, at }) {
    try {
      await this.execute(INSERT_EVENT, [
        id,
        annotationId,
        eventType,
        actorAccountId,
        actorKind,
        payload === null ? null : JSON.stringify(payload),
        formatDbTimestamp(at),
      ]);
      return 'written';
    } catch (error) {
      // The same action retried produces the same event id; that is the point of the id.
      if (!isDuplicateKeyError(error)) throw error;
      return 'already-recorded';
    }
  }

  async upsertAnalysis(annotation) {
    const row = toRow(validateAnnotation(annotation));

    try {
      await this.execute(
        INSERT_ANNOTATION,
        COLUMNS.map((column) => row[column]),
      );
      return 'inserted';
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      await this.execute(UPDATE_ANALYSIS, [...ANALYSIS_COLUMNS.map((column) => row[column]), row.id]);
      return 'updated';
    }
  }

  async findById(id) {
    const rows = await this.select(SELECT_ANNOTATION, [id]);
    return rows.length === 0 ? null : toAnnotation(rows[0]);
  }

  async listByDocument(documentId, { status = null, limit = DEFAULT_LIST_LIMIT } = {}) {
    const bounded = clampLimit(limit);
    const rows = status
      ? await this.select(SELECT_BY_DOCUMENT_STATUS, [documentId, status, bounded])
      : await this.select(SELECT_BY_DOCUMENT, [documentId, bounded]);
    return rows.map(toAnnotation);
  }

  /**
   * Event first: the verdict is the event, and the status column is only a projection. If the
   * second write is lost, the audit trail is intact and the projection can be rebuilt.
   * The existence check comes first so a bad id cannot leave an orphan audit row; verdicts are
   * human-paced, so one extra read is affordable here in a way it would not be in the crawl.
   */
  async recordVerdict(id, { status, actorAccountId, at, note = null }) {
    validateVerdict({ status, actorAccountId, at });

    if ((await this.findById(id)) === null) {
      throw new Error(`Cannot record a verdict for unknown annotation ${id}`);
    }

    await this.appendEvent({
      id: annotationEventId({ annotationId: id, eventType: status, actorAccountId, at }),
      annotationId: id,
      eventType: status,
      actorAccountId,
      actorKind: 'user',
      payload: note ? { note } : null,
      at,
    });

    const { affectedRows } = await this.execute(SET_STATUS, [status, id, status]);
    return affectedRows > 0 ? 'changed' : 'unchanged';
  }

  /**
   * Old annotations are never deleted: the verdict and its history stay queryable.
   * Projection first, event second — the opposite of a verdict. Supersession is mechanical and
   * recoverable from `superseded_by`, so a missing event is a gap we can rebuild; an event for
   * an annotation that does not exist is a lie we cannot detect later.
   */
  async supersede(previousId, nextId, { at, reason = null } = {}) {
    assertInstant(at, 'supersede at');

    const { affectedRows } = await this.execute(SET_SUPERSEDED, ['superseded', nextId, previousId]);
    if (affectedRows === 0) return false;

    await this.appendEvent({
      id: annotationEventId({ annotationId: previousId, eventType: 'superseded', at }),
      annotationId: previousId,
      eventType: 'superseded',
      actorKind: 'system',
      payload: { supersededBy: nextId, reason },
      at,
    });

    return true;
  }

  /**
   * A retired annotation has no successor: `superseded_by` stays NULL and the event payload
   * records why. Reusing supersede keeps one projection and one event shape.
   */
  async retire(id, { at, reason = null } = {}) {
    return this.supersede(id, null, { at, reason });
  }

  async listEvents(annotationId, { limit = 50 } = {}) {
    const rows = await this.select(SELECT_EVENTS, [annotationId, clampLimit(limit)]);
    return rows.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      actorAccountId: row.actor_account_id ?? null,
      actorKind: row.actor_kind,
      payload: row.payload_json ? JSON.parse(row.payload_json) : null,
      createdAt: parseDbTimestamp(row.created_at),
    }));
  }

  async countByPriority(documentId) {
    const rows = await this.select(COUNT_BY_PRIORITY, [documentId]);
    return Object.fromEntries(
      rows
        .map((row) => [row.priority, Number(row.total)])
        .sort(([left], [right]) => priorityRank(left) - priorityRank(right)),
    );
  }
}
