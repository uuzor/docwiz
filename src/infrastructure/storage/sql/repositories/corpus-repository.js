import { sql as defaultSql } from '@forge/sql';

import { CorpusRepository, RETAINED_VERSIONS } from '../../../../ports/corpus-repository.js';
import { isDuplicateKeyError, formatDbTimestamp, parseDbTimestamp, toInteger } from '../mappers.js';
import { limitClause } from '../limit.js';
import { assertInstant } from '../../../../core/instant.js';

/**
 * Block and link writes. Forge SQL has no batch statement and no transaction across statements, so
 * one page is written as: delete the version's rows, then insert the new ones one at a time. A
 * killed invocation leaves a version half-written, which is why the caller writes `indexing`
 * before the rows and `indexed` after them: an interrupted page is re-indexed, never trusted.
 *
 * `text` is capped at the column width while `char_count` keeps the untruncated length, so a long
 * paragraph is visibly long rather than silently short.
 */
const BLOCK_COLUMNS = [
  'document_id',
  'version_number',
  'block_id',
  'ordinal',
  'kind',
  'span_start',
  'span_end',
  'text',
  'char_count',
  'fingerprint',
  'entities_json',
];

const LINK_COLUMNS = [
  'document_id',
  'version_number',
  'link_id',
  'target_document_id',
  'target_title',
  'relation',
  'resolved',
];

const VERSION_COLUMNS = [
  'document_id',
  'version_number',
  'author_account_id',
  'author_kind',
  'author_source',
  'created_at',
  'message',
  'content_hash',
];

export const MAX_BLOCK_TEXT = 4000;

export const INSERT_BLOCK = `INSERT INTO document_blocks (${BLOCK_COLUMNS.join(', ')}) VALUES (${BLOCK_COLUMNS.map(() => '?').join(', ')})`;
export const DELETE_BLOCKS = `DELETE FROM document_blocks WHERE document_id = ? AND version_number = ?`;
export const PRUNE_BLOCKS = `DELETE FROM document_blocks WHERE document_id = ? AND version_number < ?`;
// Forge rejects a placeholder in LIMIT (ERROR 1210), so the bound is inlined as a
// clamped integer at call time (see ../limit.js). The exported statements carry the
// fallback bound so the schema-consistency parser still sees a bounded SELECT.
const SELECT_BLOCKS_BASE = `SELECT ${BLOCK_COLUMNS.join(', ')} FROM document_blocks WHERE document_id = ? AND version_number = ? ORDER BY ordinal`;
export const SELECT_BLOCKS = `${SELECT_BLOCKS_BASE} LIMIT 200`;

export const INSERT_LINK = `INSERT INTO document_links (${LINK_COLUMNS.join(', ')}) VALUES (${LINK_COLUMNS.map(() => '?').join(', ')})`;
export const DELETE_LINKS = `DELETE FROM document_links WHERE document_id = ? AND version_number = ?`;
export const PRUNE_LINKS = `DELETE FROM document_links WHERE document_id = ? AND version_number < ?`;
const SELECT_LINKS_BASE = `SELECT ${LINK_COLUMNS.join(', ')} FROM document_links WHERE document_id = ? AND version_number = ?`;
export const SELECT_LINKS = `${SELECT_LINKS_BASE} LIMIT 200`;

export const INSERT_VERSION = `INSERT INTO document_versions (${VERSION_COLUMNS.join(', ')}) VALUES (${VERSION_COLUMNS.map(() => '?').join(', ')})`;
export const UPDATE_VERSION = `UPDATE document_versions SET author_account_id = ?, author_kind = ?, author_source = ?, created_at = ?, message = ?, content_hash = ? WHERE document_id = ? AND version_number = ?`;
const SELECT_VERSIONS_BASE = `SELECT ${VERSION_COLUMNS.join(', ')} FROM document_versions WHERE document_id = ? ORDER BY version_number DESC`;
export const SELECT_VERSIONS = `${SELECT_VERSIONS_BASE} LIMIT 200`;

const MAX_LIMIT = 500;

export class SqlCorpusRepository extends CorpusRepository {
  constructor({ client = defaultSql } = {}) {
    super();
    this.client = client;
  }

  async run(query, params) {
    const result = await this.client.prepare(query).bindParams(...params).execute();
    return result?.rows ?? [];
  }

  async replaceDocumentVersion({ documentId, versionNumber, blocks = [], links = [] }) {
    if (!documentId) throw new TypeError('replaceDocumentVersion needs a documentId');
    if (!Number.isInteger(versionNumber)) throw new TypeError('replaceDocumentVersion needs an integer versionNumber');

    await this.run(DELETE_BLOCKS, [documentId, versionNumber]);
    await this.run(DELETE_LINKS, [documentId, versionNumber]);

    for (const block of blocks) {
      await this.run(INSERT_BLOCK, [
        documentId,
        versionNumber,
        block.id,
        block.ordinal,
        block.kind,
        block.start,
        block.end,
        block.text.slice(0, MAX_BLOCK_TEXT),
        block.charCount ?? block.text.length,
        block.fingerprint,
        block.entities ? JSON.stringify(block.entities) : null,
      ]);
    }

    for (const link of links) {
      await this.run(INSERT_LINK, [
        documentId,
        versionNumber,
        link.id,
        link.targetDocumentId ?? null,
        link.targetTitle ?? null,
        link.relation ?? 'references',
        link.resolved ? 1 : 0,
      ]);
    }

    // Retention: drop block/link rows for versions older than the retained window.
    // Runs after the inserts so a failed write keeps the previous versions intact
    // rather than pruning first and writing nothing.
    const pruneBefore = versionNumber - (RETAINED_VERSIONS - 1);
    if (pruneBefore > 0) {
      await this.run(PRUNE_BLOCKS, [documentId, pruneBefore]);
      await this.run(PRUNE_LINKS, [documentId, pruneBefore]);
    }

    return { blocks: blocks.length, links: links.length };
  }

  async listBlocks(documentId, versionNumber, { limit = 500 } = {}) {
    const rows = await this.run(`${SELECT_BLOCKS_BASE} ${limitClause(limit, { fallback: 200, max: MAX_LIMIT })}`, [
      documentId,
      versionNumber,
    ]);
    return rows.map((row) => ({
      documentId: row.document_id,
      versionNumber: Number(row.version_number),
      id: row.block_id,
      ordinal: Number(row.ordinal),
      kind: row.kind,
      start: Number(row.span_start),
      end: Number(row.span_end),
      text: row.text,
      charCount: Number(row.char_count),
      fingerprint: row.fingerprint,
      entities: row.entities_json ? JSON.parse(row.entities_json) : [],
    }));
  }

  async listLinks(documentId, versionNumber, { limit = 500 } = {}) {
    const rows = await this.run(`${SELECT_LINKS_BASE} ${limitClause(limit, { fallback: 200, max: MAX_LIMIT })}`, [
      documentId,
      versionNumber,
    ]);
    return rows.map((row) => ({
      documentId: row.document_id,
      versionNumber: Number(row.version_number),
      id: row.link_id,
      targetDocumentId: row.target_document_id ?? null,
      targetTitle: row.target_title ?? null,
      relation: row.relation,
      resolved: Boolean(toInteger(row.resolved)),
    }));
  }

  /**
   * Insert-then-update for the same reason documents uses it: a crawl mostly meets versions it has
   * not seen, and ON DUPLICATE KEY UPDATE is MySQL-only syntax the query policy rejects.
   */
  async recordVersion({ documentId, versionNumber, author, authorSource = 'version_history', createdAt, message = null, contentHash = null }) {
    assertInstant(createdAt, 'recordVersion createdAt');
    if (!author?.accountId) throw new TypeError('recordVersion needs an author accountId');

    const row = [
      documentId,
      versionNumber,
      author.accountId,
      author.kind ?? 'user',
      authorSource,
      formatDbTimestamp(createdAt),
      message === null ? null : String(message).slice(0, 1024),
      contentHash,
    ];

    try {
      await this.run(INSERT_VERSION, row);
      return { inserted: true };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    await this.run(UPDATE_VERSION, [...row.slice(2), documentId, versionNumber]);
    return { inserted: false };
  }

  async listVersions(documentId, { limit = 50 } = {}) {
    const rows = await this.run(`${SELECT_VERSIONS_BASE} ${limitClause(limit, { fallback: 200, max: MAX_LIMIT })}`, [
      documentId,
    ]);
    return rows.map((row) => ({
      documentId: row.document_id,
      versionNumber: Number(row.version_number),
      authorAccountId: row.author_account_id,
      authorKind: row.author_kind,
      authorSource: row.author_source,
      createdAt: parseDbTimestamp(row.created_at),
      message: row.message ?? null,
      contentHash: row.content_hash ?? null,
    }));
  }
}

