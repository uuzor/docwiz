import { sql as defaultSql } from '@forge/sql';

import { assertInstant } from '../../../../core/instant.js';
import { DocumentRepository } from '../../../../ports/document-repository.js';
import { limitClause } from '../limit.js';
import {
  formatDbTimestamp,
  isDuplicateKeyError,
  parseDbTimestamp,
  toInteger,
} from '../mappers.js';

/**
 * Forge SQL is TiDB behind a policy layer that rejects non-ANSI syntax, and `QUERY_TIMED_OUT`
 * means the HTTP call was cut while the query keeps running — a failed write may still commit.
 * So every statement here writes a full row and is safe to repeat, never a relative update.
 */

const COLUMNS = [
  'document_id',
  'source_kind',
  'container_id',
  'space_key',
  'space_id',
  'title',
  'file_name',
  'mime_type',
  'byte_size',
  'token_estimate',
  'current_version',
  'analyzed_version',
  'content_hash',
  'snapshot_ref',
  'index_state',
  'indexed_at',
  'last_analyzed_at',
  'updated_at',
];

const COLUMN_LIST = COLUMNS.join(', ');
const PLACEHOLDERS = COLUMNS.map(() => '?').join(', ');
const MUTABLE_COLUMNS = COLUMNS.filter((column) => column !== 'document_id');

export const INSERT_DOCUMENT = `INSERT INTO documents (${COLUMN_LIST}) VALUES (${PLACEHOLDERS})`;

export const UPDATE_DOCUMENT = `UPDATE documents SET ${MUTABLE_COLUMNS.map((column) => `${column} = ?`).join(
  ', ',
)} WHERE document_id = ?`;

export const SELECT_DOCUMENT = `SELECT ${COLUMN_LIST} FROM documents WHERE document_id = ?`;

const SELECT_BY_SPACE = `SELECT ${COLUMN_LIST} FROM documents WHERE space_key = ? ORDER BY document_id`;

// A trashed page is not part of the space any more, and returning it to callers that assume a
// listing is "the space" is how a deleted page ends up cited. Only the sweep asks for them.
const SELECT_BY_SPACE_ACTIVE = `SELECT ${COLUMN_LIST} FROM documents WHERE space_key = ? AND index_state <> 'trashed' ORDER BY document_id`;

const SELECT_IDS_AFTER = `SELECT document_id FROM documents WHERE space_key = ? AND document_id > ? ORDER BY document_id`;

const SELECT_BY_SPACE_STATE = `SELECT ${COLUMN_LIST} FROM documents WHERE space_key = ? AND index_state = ? ORDER BY document_id`;

export const MARK_INDEXED = `UPDATE documents SET index_state = ?, indexed_at = ?, content_hash = ?, current_version = ?, updated_at = ? WHERE document_id = ?`;

export const MARK_ANALYZED = `UPDATE documents SET analyzed_version = ?, last_analyzed_at = ?, updated_at = ? WHERE document_id = ?`;

export const MARK_TRASHED = `UPDATE documents SET index_state = ?, updated_at = ? WHERE document_id = ?`;
export const MARK_STALE = `UPDATE documents SET index_state = ?, current_version = ?, updated_at = ? WHERE document_id = ?`;
export const COUNT_BY_STATE = `SELECT index_state, COUNT(*) AS total FROM documents WHERE space_key = ? GROUP BY index_state`;

const MAX_LIMIT = 500;

export function toDocument(row) {
  return {
    documentId: row.document_id,
    sourceKind: row.source_kind,
    containerId: row.container_id ?? null,
    spaceKey: row.space_key,
    spaceId: row.space_id,
    title: row.title,
    fileName: row.file_name ?? null,
    mimeType: row.mime_type ?? null,
    byteSize: toInteger(row.byte_size),
    tokenEstimate: toInteger(row.token_estimate),
    currentVersion: Number(row.current_version),
    analyzedVersion: toInteger(row.analyzed_version),
    contentHash: row.content_hash ?? null,
    snapshotRef: row.snapshot_ref ?? null,
    indexState: row.index_state,
    indexedAt: parseDbTimestamp(row.indexed_at),
    lastAnalyzedAt: parseDbTimestamp(row.last_analyzed_at),
    updatedAt: parseDbTimestamp(row.updated_at),
  };
}

export function toRow(document) {
  return {
    document_id: document.documentId,
    source_kind: document.sourceKind,
    container_id: document.containerId ?? null,
    space_key: document.spaceKey,
    space_id: document.spaceId,
    title: document.title,
    file_name: document.fileName ?? null,
    mime_type: document.mimeType ?? null,
    byte_size: document.byteSize ?? null,
    token_estimate: document.tokenEstimate ?? null,
    current_version: document.currentVersion,
    analyzed_version: document.analyzedVersion ?? null,
    content_hash: document.contentHash ?? null,
    snapshot_ref: document.snapshotRef ?? null,
    index_state: document.indexState,
    indexed_at: document.indexedAt ? formatDbTimestamp(document.indexedAt) : null,
    last_analyzed_at: document.lastAnalyzedAt ? formatDbTimestamp(document.lastAnalyzedAt) : null,
    updated_at: formatDbTimestamp(document.updatedAt),
  };
}

export class SqlDocumentRepository extends DocumentRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async run(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    return result?.rows ?? [];
  }

  /**
   * Insert first because a crawl mostly writes new rows; fall back to a full-row UPDATE when the
   * row exists. ON DUPLICATE KEY UPDATE would be one round trip, but it is MySQL-only syntax and
   * the query policy rejects non-ANSI queries.
   */
  async upsert(document) {
    const row = toRow(document);
    try {
      await this.run(
        INSERT_DOCUMENT,
        COLUMNS.map((column) => row[column]),
      );
      return 'inserted';
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      await this.run(UPDATE_DOCUMENT, [...MUTABLE_COLUMNS.map((column) => row[column]), row.document_id]);
      return 'updated';
    }
  }

  async findById(documentId) {
    const rows = await this.run(SELECT_DOCUMENT, [documentId]);
    return rows.length === 0 ? null : toDocument(rows[0]);
  }

  async listBySpace(spaceKey, { state = null, includeTrashed = false, limit = 200 } = {}) {
    const bounded = limitClause(limit, { fallback: 200, max: MAX_LIMIT });
    if (state) {
      return (await this.run(`${SELECT_BY_SPACE_STATE} ${bounded}`, [spaceKey, state])).map(toDocument);
    }
    const query = includeTrashed ? SELECT_BY_SPACE : SELECT_BY_SPACE_ACTIVE;
    return (await this.run(`${query} ${bounded}`, [spaceKey])).map(toDocument);
  }

  async listDocumentIds(spaceKey, { after = '', limit = 500 } = {}) {
    const bounded = limitClause(limit, { fallback: 500, max: MAX_LIMIT });
    const rows = await this.run(`${SELECT_IDS_AFTER} ${bounded}`, [spaceKey, String(after ?? '')]);
    return rows.map((row) => String(row.document_id));
  }

  async markIndexed(documentId, { version, contentHash = null, at }) {
    const stamp = formatDbTimestamp(assertInstant(at, 'markIndexed at'));
    await this.run(MARK_INDEXED, ['indexed', stamp, contentHash, version, stamp, documentId]);
  }

  async markAnalyzed(documentId, { version, at }) {
    const stamp = formatDbTimestamp(assertInstant(at, 'markAnalyzed at'));
    await this.run(MARK_ANALYZED, [version, stamp, stamp, documentId]);
  }

  async markTrashed(documentId, { at }) {
    const stamp = formatDbTimestamp(assertInstant(at, 'markTrashed at'));
    await this.run(MARK_TRASHED, ['trashed', stamp, documentId]);
  }

  async markStale(documentId, { version, at }) {
    if (!Number.isInteger(version)) throw new TypeError('markStale needs an integer version');
    const stamp = formatDbTimestamp(assertInstant(at, 'markStale at'));
    await this.run(MARK_STALE, ['stale', version, stamp, documentId]);
  }

  async countByState(spaceKey) {
    const rows = await this.run(COUNT_BY_STATE, [spaceKey]);
    return Object.fromEntries(rows.map((row) => [row.index_state, Number(row.total)]));
  }
}
