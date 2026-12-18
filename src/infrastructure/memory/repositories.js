import { randomUUID } from 'node:crypto';

import { startOfUtcDay, windowHourOf } from '../../core/budget.js';
import { assertInstant } from '../../core/instant.js';
import { priorityRank } from '../../core/taxonomy.js';
import { AnnotationRepository } from '../../ports/annotation-repository.js';
import { ConfigRepository } from '../../ports/config-repository.js';
import { CorpusRepository } from '../../ports/corpus-repository.js';
import { DocumentRepository } from '../../ports/document-repository.js';
import { JobRepository } from '../../ports/job-repository.js';
import { LlmUsageRepository, validateUsage } from '../../ports/llm-usage-repository.js';
import { SpaceRepository } from '../../ports/space-repository.js';

/**
 * Port implementations backed by Maps, for tests and for local runs without a database. They
 * follow the SQL rules that matter: analysis fields are refreshed while human fields survive, and
 * a repeated write converges instead of duplicating. They are not a production store: nothing
 * survives the process.
 */

export class InMemoryAnnotationRepository extends AnnotationRepository {
  constructor() {
    super();
    this.rows = new Map();
    this.events = [];
  }

  async upsertAnalysis(annotation) {
    const existing = this.rows.get(annotation.id);

    if (!existing) {
      this.rows.set(annotation.id, { ...annotation, priorityRank: priorityRank(annotation.priority) });
      return 'inserted';
    }

    this.rows.set(annotation.id, {
      ...annotation,
      priorityRank: priorityRank(annotation.priority),
      status: existing.status,
      supersededBy: existing.supersededBy,
      createdAt: existing.createdAt,
    });
    return 'updated';
  }

  async findById(id) {
    return this.rows.get(id) ?? null;
  }

  async listByDocument(documentId) {
    return [...this.rows.values()]
      .filter((row) => row.documentId === documentId)
      .sort((left, right) => priorityRank(left.priority) - priorityRank(right.priority) || left.createdAt - right.createdAt);
  }

  async recordVerdict(id, { status, actorAccountId, at }) {
    const row = this.rows.get(id);
    if (!row) throw new Error(`Cannot record a verdict for unknown annotation ${id}`);
    if (row.status === status) return 'unchanged';

    this.rows.set(id, { ...row, status });
    this.events.push({ annotationId: id, eventType: status, actorAccountId, at });
    return 'changed';
  }

  async supersede(previousId, nextId, { at, reason = null } = {}) {
    const row = this.rows.get(previousId);
    if (!row || row.status === 'superseded') return false;

    this.rows.set(previousId, { ...row, status: 'superseded', supersededBy: nextId });
    this.events.push({ annotationId: previousId, eventType: 'superseded', at, payload: { supersededBy: nextId, reason } });
    return true;
  }

  async retire(id, { at, reason = null } = {}) {
    return this.supersede(id, null, { at, reason });
  }

  async listEvents(annotationId) {
    return this.events.filter((event) => event.annotationId === annotationId);
  }

  async countByPriority(documentId) {
    const counts = {};
    for (const row of this.rows.values()) {
      if (row.documentId === documentId && row.status !== 'superseded') {
        counts[row.priority] = (counts[row.priority] ?? 0) + 1;
      }
    }
    return counts;
  }
}

export class InMemoryDocumentRepository extends DocumentRepository {
  constructor() {
    super();
    this.rows = new Map();
  }

  async upsert(document) {
    const outcome = this.rows.has(document.documentId) ? 'updated' : 'inserted';
    this.rows.set(document.documentId, { ...this.rows.get(document.documentId), ...document });
    return outcome;
  }

  async findById(documentId) {
    return this.rows.get(documentId) ?? null;
  }

  async listBySpace(spaceKey, { state = null, includeTrashed = false } = {}) {
    return [...this.rows.values()].filter(
      (row) =>
        row.spaceKey === spaceKey &&
        (state ? row.indexState === state : includeTrashed || row.indexState !== 'trashed'),
    );
  }

  async listDocumentIds(spaceKey, { after = '', limit = 500 } = {}) {
    return [...this.rows.values()]
      .filter((row) => row.spaceKey === spaceKey && row.documentId > after)
      .map((row) => row.documentId)
      .sort()
      .slice(0, limit);
  }

  async markIndexed(documentId, { version, contentHash = null, at }) {
    const row = this.rows.get(documentId);
    if (!row) throw new Error(`Unknown document ${documentId}`);
    this.rows.set(documentId, { ...row, indexState: 'indexed', indexedAt: at, analyzedVersion: row.analyzedVersion ?? null, contentHash: contentHash ?? row.contentHash, currentVersion: version });
  }

  async markAnalyzed(documentId, { version, at }) {
    const row = this.rows.get(documentId);
    if (!row) throw new Error(`Unknown document ${documentId}`);
    this.rows.set(documentId, { ...row, analyzedVersion: version, lastAnalyzedAt: at });
  }

  async markTrashed(documentId, { at }) {
    const row = this.rows.get(documentId);
    if (!row) return;
    this.rows.set(documentId, { ...row, indexState: 'trashed', updatedAt: at });
  }

  async markStale(documentId, { version, at }) {
    const row = this.rows.get(documentId);
    if (!row) return;
    this.rows.set(documentId, { ...row, indexState: 'stale', currentVersion: version, updatedAt: at });
  }

  async countByState(spaceKey) {
    const counts = {};
    for (const row of this.rows.values()) {
      if (row.spaceKey === spaceKey) counts[row.indexState] = (counts[row.indexState] ?? 0) + 1;
    }
    return counts;
  }
}

export class InMemoryJobRepository extends JobRepository {
  constructor() {
    super();
    this.rows = new Map();
  }

  async claim({ jobId, kind, documentId = null, requestedBy = null, at }) {
    const existing = this.rows.get(jobId);
    if (existing) {
      if (existing.state !== 'failed') return false;
      this.rows.set(jobId, { ...existing, state: 'queued', attempts: existing.attempts + 1, errorCode: null, finishedAt: null });
      return true;
    }

    this.rows.set(jobId, {
      jobId,
      kind,
      documentId,
      state: 'queued',
      attempts: 1,
      requestedBy,
      errorCode: null,
      createdAt: at,
      finishedAt: null,
    });
    return true;
  }

  async markRunning(jobId) {
    const row = this.rows.get(jobId);
    if (row) this.rows.set(jobId, { ...row, state: 'running' });
  }

  async finish(jobId, state, at, errorCode = null) {
    const row = this.rows.get(jobId);
    if (row) this.rows.set(jobId, { ...row, state, errorCode, finishedAt: at });
  }

  async findById(jobId) {
    return this.rows.get(jobId) ?? null;
  }
}

export class InMemoryConfigRepository extends ConfigRepository {
  constructor(initial = {}) {
    super();
    this.values = new Map(Object.entries(initial));
  }

  async get(key) {
    return this.values.get(key) ?? null;
  }

  async set(key, value) {
    this.values.set(key, value);
    return 'inserted';
  }
}

export class InMemoryCorpusRepository extends CorpusRepository {
  constructor() {
    super();
    this.blocks = new Map();
    this.links = new Map();
    this.versions = new Map();
  }

  async replaceDocumentVersion({ documentId, versionNumber, blocks = [], links = [] }) {
    this.blocks.set(`${documentId}:${versionNumber}`, blocks.map((block) => ({ ...block, documentId, versionNumber })));
    this.links.set(`${documentId}:${versionNumber}`, links.map((link) => ({ ...link, documentId, versionNumber })));
    return { blocks: blocks.length, links: links.length };
  }

  async listBlocks(documentId, versionNumber) {
    return [...(this.blocks.get(`${documentId}:${versionNumber}`) ?? [])];
  }

  async listLinks(documentId, versionNumber) {
    return [...(this.links.get(`${documentId}:${versionNumber}`) ?? [])];
  }

  async recordVersion({ documentId, versionNumber, author, authorSource = 'version_history', createdAt, message = null, contentHash = null }) {
    const key = `${documentId}:${versionNumber}`;
    const inserted = !this.versions.has(key);
    this.versions.set(key, {
      documentId,
      versionNumber,
      authorAccountId: author?.accountId ?? null,
      authorKind: author?.kind ?? 'user',
      authorSource,
      createdAt,
      message,
      contentHash,
    });
    return { inserted };
  }

  async listVersions(documentId, { limit = 50 } = {}) {
    return [...this.versions.values()]
      .filter((row) => row.documentId === documentId)
      .sort((left, right) => right.versionNumber - left.versionNumber)
      .slice(0, limit);
  }
}

export class InMemorySpaceRepository extends SpaceRepository {
  constructor() {
    super();
    this.rows = new Map();
  }

  async get(spaceKey) {
    const row = this.rows.get(spaceKey);
    return row ? { ...row } : null;
  }

  async claimRun({ spaceKey, spaceId = null, source = 'confluence', at, staleAfterMs, claimToken = randomUUID() }) {
    const existing = this.rows.get(spaceKey);

    if (!existing) {
      this.rows.set(spaceKey, {
        spaceKey,
        spaceId: spaceId ?? spaceKey,
        source,
        teamAri: null,
        state: 'indexing',
        cursorDocumentId: claimToken,
        claimToken,
        documentsIndexed: 0,
        lastFullRun: null,
        lastRunState: 'running',
        lastError: null,
        updatedAt: at,
      });
      return { claimed: true, resumed: false, documentsIndexed: 0, claimToken };
    }

    const fresh = existing.lastRunState === 'running' && at.getTime() - existing.updatedAt.getTime() < staleAfterMs;
    if (fresh) {
      return {
        claimed: false,
        resumed: false,
        documentsIndexed: existing.documentsIndexed,
        reason: 'already_running',
      };
    }

    this.rows.set(spaceKey, {
      ...existing,
      state: 'indexing',
      lastRunState: 'running',
      cursorDocumentId: claimToken,
      claimToken,
      lastError: null,
      updatedAt: at,
    });
    return {
      claimed: true,
      resumed: existing.documentsIndexed > 0,
      documentsIndexed: existing.documentsIndexed,
      claimToken,
    };
  }

  async progress({ spaceKey, documentsIndexed, at }) {
    const existing = this.rows.get(spaceKey);
    if (!existing) throw new Error(`unknown space: ${spaceKey}`);
    this.rows.set(spaceKey, { ...existing, documentsIndexed, updatedAt: at });
  }

  async finish({ spaceKey, at, state = 'complete', error = null }) {
    const existing = this.rows.get(spaceKey);
    if (!existing) throw new Error(`unknown space: ${spaceKey}`);
    this.rows.set(spaceKey, {
      ...existing,
      state: 'idle',
      lastRunState: state,
      lastError: error,
      cursorDocumentId: null,
      claimToken: null,
      lastFullRun: state === 'complete' ? at : existing.lastFullRun,
      updatedAt: at,
    });
  }

  async list({ state = null, limit = 100 } = {}) {
    return [...this.rows.values()]
      .filter((row) => (state ? row.state === state : true))
      .sort((left, right) => left.updatedAt - right.updatedAt)
      .slice(0, limit)
      .map((row) => ({ ...row }));
  }
}

/**
 * The ledger fake. Space is resolved through the injected document repository when
 * one is given (the SQL ledger joins `documents` for the same fact); a recorded row
 * may instead carry `spaceKey` directly, which is how gate tests seed spend without
 * standing up document rows. Production rows never rely on the carried field.
 */
export class InMemoryLlmUsageRepository extends LlmUsageRepository {
  constructor({ documentRepository = null } = {}) {
    super();
    this.rows = new Map();
    this.documentRepository = documentRepository;
  }

  async record(usage) {
    const validated = validateUsage(usage);
    if (this.rows.has(validated.id)) return 'already-recorded';
    this.rows.set(validated.id, {
      ...validated,
      windowHour: validated.windowHour instanceof Date ? validated.windowHour : windowHourOf(validated.at),
    });
    return 'written';
  }

  async sumTokensForSpaceOnDay(spaceKey, { dayStart } = {}) {
    // Same contract as the SQL ledger, which throws before querying: a fake that
    // quietly sums to 0 for a null space would hide exactly the production failure.
    if (!spaceKey) throw new TypeError('sumTokensForSpaceOnDay needs a spaceKey');
    const start = startOfUtcDay(assertInstant(dayStart, 'sumTokensForSpaceOnDay dayStart'));
    const end = new Date(start.getTime() + 86_400_000);
    let total = 0;

    for (const row of this.rows.values()) {
      if (row.windowHour < start || row.windowHour >= end) continue;
      let rowSpace = row.spaceKey ?? null;
      if (!rowSpace && this.documentRepository && row.documentId) {
        rowSpace = (await this.documentRepository.findById(row.documentId))?.spaceKey ?? null;
      }
      if (rowSpace !== spaceKey) continue;
      total += row.tokensIn + row.tokensOut;
    }
    return total;
  }
}
