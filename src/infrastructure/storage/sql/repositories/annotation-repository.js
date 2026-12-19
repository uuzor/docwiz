import { sql as defaultSql } from '@forge/sql';

import { annotationEventId, annotationLinkedEventId } from '../../../../core/ids.js';
import { MAX_QUOTE_EXCERPT, priorityRank } from '../../../../core/taxonomy.js';
import {
  AnnotationRepository,
  DEFAULT_LINK_LIMIT,
  DEFAULT_LIST_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  MAX_LINK_LIMIT,
  MAX_LIST_LIMIT,
  MAX_SEARCH_LIMIT,
  assertInstant,
  validateAnnotation,
  validateLink,
  validateVerdict,
} from '../../../../ports/annotation-repository.js';
import { limitClause } from '../limit.js';
import {
  formatDbTimestamp,
  isDuplicateKeyError,
  parseDbTimestamp,
  parseJsonStringArray,
  toInteger,
} from '../mappers.js';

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
  'reason',
  'next_step',
  'author_account_id',
  'author_source',
  'created_at',
  'superseded_by',
  'change_kind',
  'changed_at_version',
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
  'reason',
  'next_step',
  'author_account_id',
  'author_source',
  'change_kind',
  'changed_at_version',
];

const COLUMN_LIST = COLUMNS.join(', ');
const PLACEHOLDERS = COLUMNS.map(() => '?').join(', ');

export const INSERT_ANNOTATION = `INSERT INTO annotations (${COLUMN_LIST}) VALUES (${PLACEHOLDERS})`;

export const UPDATE_ANALYSIS = `UPDATE annotations SET ${ANALYSIS_COLUMNS.map((column) => `${column} = ?`).join(
  ', ',
)} WHERE id = ?`;

export const SELECT_ANNOTATION = `SELECT ${COLUMN_LIST} FROM annotations WHERE id = ?`;

const SELECT_BY_DOCUMENT = `SELECT ${COLUMN_LIST} FROM annotations WHERE document_id = ? ORDER BY priority_rank, created_at`;

const SELECT_BY_DOCUMENT_STATUS = `SELECT ${COLUMN_LIST} FROM annotations WHERE document_id = ? AND status = ? ORDER BY priority_rank, created_at`;

// Space search joins `documents` for the space, the analyzed version and the trash state.
// Deliberately not exported: test/schema-repository-consistency.test.js parses single-table
// statements and cannot see qualified columns from two tables. The join itself is proven by
// test/integration/annotation-repository.tidb.test.js against a real server (same rule as
// the llm_usage ledger).
const SEARCH_BY_SPACE_BASE = `SELECT ${COLUMNS.map((column) => `annotations.${column}`).join(', ')}, documents.title AS document_title, documents.space_key AS space_key, documents.current_version AS document_current_version, documents.analyzed_version AS document_analyzed_version, documents.index_state AS document_index_state, documents.updated_at AS document_updated_at, documents.labels AS document_labels FROM annotations JOIN documents ON documents.document_id = annotations.document_id WHERE documents.space_key = ? AND documents.index_state <> 'trashed' AND annotations.version_number = documents.analyzed_version AND annotations.status <> 'superseded'`;

/**
 * Space-wide totals, folded from one grouped query rather than three. Same visibility rules as
 * SEARCH_BY_SPACE_BASE: analyzed version only, never superseded, never on a trashed page.
 */
const COUNT_BY_SPACE_BASE = `SELECT annotations.priority, annotations.category, annotations.status, COUNT(*) AS total FROM annotations JOIN documents ON documents.document_id = annotations.document_id WHERE documents.space_key = ? AND documents.index_state <> 'trashed' AND annotations.version_number = documents.analyzed_version AND annotations.status <> 'superseded'`;
export const COUNT_BY_SPACE = `${COUNT_BY_SPACE_BASE} GROUP BY annotations.priority, annotations.category, annotations.status`;

/** Documents ranked by what still needs a human: critical first, then high, then volume. */
const COUNT_BY_DOCUMENT_IN_SPACE_BASE = `SELECT annotations.document_id, documents.title AS document_title, documents.current_version AS current_version, COUNT(*) AS total, SUM(CASE WHEN annotations.priority = 'critical' THEN 1 ELSE 0 END) AS critical, SUM(CASE WHEN annotations.priority = 'high' THEN 1 ELSE 0 END) AS high, SUM(CASE WHEN annotations.status IN ('needs_verification', 'inferred', 'needs_reverification') THEN 1 ELSE 0 END) AS needs_verification FROM annotations JOIN documents ON documents.document_id = annotations.document_id WHERE documents.space_key = ? AND documents.index_state <> 'trashed' AND annotations.version_number = documents.analyzed_version AND annotations.status <> 'superseded' AND annotations.status NOT IN ('rejected', 'resolved')`;
export const COUNT_BY_DOCUMENT_IN_SPACE = `${COUNT_BY_DOCUMENT_IN_SPACE_BASE} GROUP BY annotations.document_id, documents.title ORDER BY critical DESC, high DESC, total DESC, annotations.document_id ASC`;

// Same shape as SEARCH_BY_SPACE_BASE: a base statement plus a clamped LIMIT at call time.
const RECENT_DRIFT_BASE = `SELECT annotations.id, annotations.document_id, documents.title AS document_title, documents.space_key, annotations.category, annotations.priority, annotations.quote_excerpt, annotations.change_kind, annotations.changed_at_version, annotations.status, documents.labels AS document_labels, documents.last_analyzed_at AS last_analyzed_at FROM annotations JOIN documents ON documents.document_id = annotations.document_id WHERE documents.space_key = ? AND documents.index_state <> 'trashed' AND annotations.change_kind IN ('added', 'removed', 'unflagged') AND annotations.changed_at_version = documents.analyzed_version`;
const RECENT_DRIFT_ORDER = 'ORDER BY annotations.changed_at_version DESC, annotations.priority_rank ASC, annotations.id ASC';

export const INSERT_EVENT = `INSERT INTO annotation_events (id, annotation_id, event_type, actor_account_id, actor_kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`;

export const INSERT_LINK = `INSERT INTO annotation_links (id, annotation_id, relation, target_type, target_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`;

export const SET_STATUS = `UPDATE annotations SET status = ? WHERE id = ? AND status <> ?`;

export const SET_SUPERSEDED = `UPDATE annotations SET status = ?, superseded_by = ?, change_kind = ?, changed_at_version = ? WHERE id = ?`;

const SELECT_EVENTS = `SELECT id, event_type, actor_account_id, actor_kind, payload_json, created_at FROM annotation_events WHERE annotation_id = ? ORDER BY created_at`;

const SELECT_LINKS = `SELECT id, annotation_id, relation, target_type, target_id, created_at FROM annotation_links WHERE annotation_id = ? ORDER BY created_at, id`;

export const COUNT_BY_PRIORITY = `SELECT priority, COUNT(*) AS total FROM annotations WHERE document_id = ? GROUP BY priority`;

const listLimit = (limit) => limitClause(limit, { fallback: DEFAULT_LIST_LIMIT, max: MAX_LIST_LIMIT });

/** `null` means "no document filter"; `[]` means "no readable documents" and is handled first. */
function normaliseDocumentIds(documentIds) {
  if (documentIds === null || documentIds === undefined) return null;
  return [...new Set(documentIds.map((id) => String(id)).filter(Boolean))].slice(0, 500);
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
    reason: row.reason ?? null,
    nextStep: row.next_step ?? null,
    authorAccountId: row.author_account_id ?? null,
    authorSource: row.author_source,
    createdAt: parseDbTimestamp(row.created_at),
    supersededBy: row.superseded_by ?? null,
    changeKind: row.change_kind ?? null,
    changedAtVersion:
      row.changed_at_version === null || row.changed_at_version === undefined
        ? null
        : Number(row.changed_at_version),
  };
}

/** A search hit is an annotation plus the document facts the join made free. */
function toSearchAnnotation(row) {
  return {
    ...toAnnotation(row),
    documentTitle: row.document_title ?? null,
    spaceKey: row.space_key ?? null,
    documentCurrentVersion: toInteger(row.document_current_version),
    documentAnalyzedVersion: toInteger(row.document_analyzed_version),
    documentIndexState: row.document_index_state ?? null,
    documentUpdatedAt: row.document_updated_at ? parseDbTimestamp(row.document_updated_at) : null,
    documentLabels: parseJsonStringArray(row.document_labels),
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
    reason: annotation.reason ? String(annotation.reason).slice(0, 140) : null,
    next_step: annotation.nextStep ? String(annotation.nextStep).slice(0, 140) : null,
    author_account_id: annotation.authorAccountId ?? null,
    author_source: annotation.authorSource,
    created_at: formatDbTimestamp(annotation.createdAt ?? new Date()),
    superseded_by: annotation.supersededBy ?? null,
    change_kind: annotation.changeKind ?? null,
    changed_at_version: annotation.changedAtVersion ?? null,
  };
}

function toLink(row) {
  return {
    id: row.id,
    annotationId: row.annotation_id,
    relation: row.relation,
    targetType: row.target_type,
    targetId: row.target_id,
    createdAt: parseDbTimestamp(row.created_at),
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

  /**
   * Insert the link, then append the audit event. Existence is checked first so a bad id
   * cannot leave an orphan link or event. A duplicate link is an idempotent replay, not an
   * error: the deterministic id is the dedupe.
   */
  async recordLink(link) {
    const validated = validateLink(link);
    if ((await this.findById(validated.annotationId)) === null) {
      throw new Error(`Cannot record a link for unknown annotation ${validated.annotationId}`);
    }

    let outcome = 'inserted';
    try {
      await this.execute(INSERT_LINK, [
        validated.id,
        validated.annotationId,
        validated.relation,
        validated.targetType,
        validated.targetId,
        formatDbTimestamp(validated.at),
      ]);
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      outcome = 'existing';
    }

    await this.appendEvent({
      id: annotationLinkedEventId({ annotationId: validated.annotationId, linkId: validated.id }),
      annotationId: validated.annotationId,
      eventType: 'linked',
      actorAccountId: validated.actorAccountId,
      actorKind: 'user',
      payload:
        validated.payload ?? {
          linkId: validated.id,
          relation: validated.relation,
          targetType: validated.targetType,
          targetId: validated.targetId,
        },
      at: validated.at,
    });

    return outcome;
  }

  async listLinks(annotationId, { limit = DEFAULT_LINK_LIMIT } = {}) {
    const bounded = limitClause(limit, { fallback: DEFAULT_LINK_LIMIT, max: MAX_LINK_LIMIT });
    const rows = await this.select(`${SELECT_LINKS} ${bounded}`, [String(annotationId)]);
    return rows.map(toLink);
  }

  async listLinksForAnnotations(annotationIds, { limit = 500 } = {}) {
    const ids = [...new Set((annotationIds ?? []).map((id) => String(id)).filter(Boolean))].slice(0, 100);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => '?').join(', ');
    const bounded = limitClause(limit, { fallback: 500, max: 500 });
    const query = `SELECT id, annotation_id, relation, target_type, target_id, created_at FROM annotation_links WHERE annotation_id IN (${placeholders}) ORDER BY annotation_id, created_at, id ${bounded}`;
    const rows = await this.select(query, ids);
    return rows.map(toLink);
  }

  async listByDocument(documentId, { status = null, limit = DEFAULT_LIST_LIMIT } = {}) {
    const rows = status
      ? await this.select(`${SELECT_BY_DOCUMENT_STATUS} ${listLimit(limit)}`, [documentId, status])
      : await this.select(`${SELECT_BY_DOCUMENT} ${listLimit(limit)}`, [documentId]);
    return rows.map(toAnnotation);
  }

  /**
   * Cross-document search within a space. The filter values are bound parameters; only the
   * clamped limit and offset are part of the statement text, because Forge rejects placeholders
   * in LIMIT/OFFSET. An offset lets callers page past rows on unreadable pages without raising
   * the hard candidate cap.
   */
  async searchBySpace(
    spaceKey,
    { category = null, priority = null, status = null, limit = DEFAULT_SEARCH_LIMIT, offset = 0 } = {},
  ) {
    if (!spaceKey) throw new TypeError('searchBySpace needs a spaceKey');

    const filters = [];
    const params = [String(spaceKey)];
    if (category) {
      filters.push('annotations.category = ?');
      params.push(String(category));
    }
    if (priority) {
      filters.push('annotations.priority = ?');
      params.push(String(priority));
    }
    if (status) {
      const wanted = String(status);
      // Legacy findings were stored as `inferred`; the review queue and the dashboard treat both
      // machine-unverified states as "Needs review", so the filter matches both.
      if (wanted === 'needs_verification') {
        filters.push("annotations.status IN ('needs_verification', 'inferred')");
      } else {
        filters.push('annotations.status = ?');
        params.push(wanted);
      }
    }

    const where = filters.length > 0 ? ` AND ${filters.join(' AND ')}` : '';
    const bounded = limitClause(limit, { fallback: DEFAULT_SEARCH_LIMIT, max: MAX_SEARCH_LIMIT });
    const offsetNumber = Math.max(0, Math.trunc(Number(offset)) || 0);
    const offsetClause = offsetNumber > 0 ? ` OFFSET ${offsetNumber}` : '';
    const query = `${SEARCH_BY_SPACE_BASE}${where} ORDER BY annotations.priority_rank, annotations.created_at, annotations.id ${bounded}${offsetClause}`;
    const rows = await this.select(query, params);
    return rows.map(toSearchAnnotation);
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
  async supersede(previousId, nextId, { at, reason = null, changeKind = null, changedAtVersion = null } = {}) {
    assertInstant(at, 'supersede at');

    const { affectedRows } = await this.execute(SET_SUPERSEDED, [
      'superseded',
      nextId,
      changeKind,
      changedAtVersion,
      previousId,
    ]);
    if (affectedRows === 0) return false;

    await this.appendEvent({
      id: annotationEventId({ annotationId: previousId, eventType: 'superseded', at }),
      annotationId: previousId,
      eventType: 'superseded',
      actorKind: 'system',
      payload: { supersededBy: nextId, reason, changeKind, changedAtVersion },
      at,
    });

    return true;
  }

  /**
   * A retired annotation has no successor: `superseded_by` stays NULL and the event payload
   * records why. Reusing supersede keeps one projection and one event shape.
   */
  async retire(id, { at, reason = null, changeKind = null, changedAtVersion = null } = {}) {
    return this.supersede(id, null, { at, reason, changeKind, changedAtVersion });
  }

  /**
   * Findings whose state changed in the version the document is currently analysed at. Only the
   * latest analysis counts: a changelog of every edit ever made is a history, not a dashboard.
   */
  async recentDrift(spaceKey, { limit = 20, documentIds = null } = {}) {
    if (!spaceKey) throw new TypeError('recentDrift needs a spaceKey');
    const allowed = normaliseDocumentIds(documentIds);
    if (allowed !== null && allowed.length === 0) return [];

    const bounded = limitClause(limit, { fallback: 20, max: 500 });
    const filter = allowed === null ? '' : ` AND annotations.document_id IN (${allowed.map(() => '?').join(', ')})`;
    const rows = await this.select(`${RECENT_DRIFT_BASE}${filter} ${RECENT_DRIFT_ORDER} ${bounded}`, [
      String(spaceKey),
      ...(allowed ?? []),
    ]);
    return rows.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      documentTitle: row.document_title ?? null,
      spaceKey: row.space_key,
      category: row.category,
      priority: row.priority,
      quoteExcerpt: row.quote_excerpt,
      changeKind: row.change_kind,
      changedAtVersion: Number(row.changed_at_version),
      status: row.status,
      documentLabels: parseJsonStringArray(row.document_labels),
      lastAnalyzedAt: parseDbTimestamp(row.last_analyzed_at),
    }));
  }

  async listEvents(annotationId, { limit = 50 } = {}) {
    const rows = await this.select(`${SELECT_EVENTS} ${listLimit(limit)}`, [annotationId]);
    return rows.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      actorAccountId: row.actor_account_id ?? null,
      actorKind: row.actor_kind,
      payload: row.payload_json ? JSON.parse(row.payload_json) : null,
      createdAt: parseDbTimestamp(row.created_at),
    }));
  }

  /** Totals for the dashboard: per priority, per category, per status, and the grand total. */
  async countBySpace(spaceKey, { documentIds = null } = {}) {
    if (!spaceKey) throw new TypeError('countBySpace needs a spaceKey');
    const allowed = normaliseDocumentIds(documentIds);
    if (allowed !== null && allowed.length === 0) {
      return { byPriority: {}, byCategory: {}, byStatus: {}, total: 0 };
    }

    const filter = allowed === null ? '' : ` AND annotations.document_id IN (${allowed.map(() => '?').join(', ')})`;
    const rows = await this.select(`${COUNT_BY_SPACE_BASE}${filter} GROUP BY annotations.priority, annotations.category, annotations.status`, [
      String(spaceKey),
      ...(allowed ?? []),
    ]);
    const byPriority = {};
    const byCategory = {};
    const byStatus = {};

    for (const row of rows) {
      const total = Number(row.total);
      byPriority[row.priority] = (byPriority[row.priority] ?? 0) + total;
      byCategory[row.category] = (byCategory[row.category] ?? 0) + total;
      byStatus[row.status] = (byStatus[row.status] ?? 0) + total;
    }

    return { byPriority, byCategory, byStatus, total: Object.values(byPriority).reduce((sum, value) => sum + value, 0) };
  }

  /** The documents carrying the most unresolved findings, worst first. */
  async countByDocumentInSpace(spaceKey, { limit = 10, documentIds = null } = {}) {
    if (!spaceKey) throw new TypeError('countByDocumentInSpace needs a spaceKey');
    const allowed = normaliseDocumentIds(documentIds);
    if (allowed !== null && allowed.length === 0) return [];

    const bounded = limitClause(limit, { fallback: 10, max: 500 });
    const filter = allowed === null ? '' : ` AND annotations.document_id IN (${allowed.map(() => '?').join(', ')})`;
    const rows = await this.select(
      `${COUNT_BY_DOCUMENT_IN_SPACE_BASE}${filter} GROUP BY annotations.document_id, documents.title ORDER BY critical DESC, high DESC, total DESC, annotations.document_id ASC ${bounded}`,
      [String(spaceKey), ...(allowed ?? [])],
    );
    return rows.map((row) => ({
      documentId: row.document_id,
      documentTitle: row.document_title ?? null,
      // Lets the dashboard say "the page has moved on" without a second read per row.
      currentVersion: row.current_version === null || row.current_version === undefined ? null : Number(row.current_version),
      total: Number(row.total),
      critical: Number(row.critical ?? 0),
      high: Number(row.high ?? 0),
      needsVerification: Number(row.needs_verification ?? 0),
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
