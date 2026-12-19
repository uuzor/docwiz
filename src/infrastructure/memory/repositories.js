import { randomUUID } from 'node:crypto';

import { annotationLinkedEventId } from '../../core/ids.js';
import { startOfUtcDay, windowHourOf } from '../../core/budget.js';
import { assertInstant } from '../../core/instant.js';
import { priorityRank } from '../../core/taxonomy.js';
import { AnnotationRepository, validateLink } from '../../ports/annotation-repository.js';
import { ConfigRepository } from '../../ports/config-repository.js';
import { CorpusRepository, RETAINED_VERSIONS } from '../../ports/corpus-repository.js';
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
  constructor({ documentRepository = null } = {}) {
    super();
    this.rows = new Map();
    this.events = [];
    this.links = new Map();
    // searchBySpace joins documents (space, analyzed version, trash state); the SQL
    // repository does that in SQL, the fake needs the document repository injected.
    this.documentRepository = documentRepository;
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

  async recordLink(link) {
    const validated = validateLink(link);
    if (!this.rows.has(validated.annotationId)) {
      throw new Error(`Cannot record a link for unknown annotation ${validated.annotationId}`);
    }

    const outcome = this.links.has(validated.id) ? 'existing' : 'inserted';
    if (outcome === 'inserted') {
      this.links.set(validated.id, {
        id: validated.id,
        annotationId: validated.annotationId,
        relation: validated.relation,
        targetType: validated.targetType,
        targetId: validated.targetId,
        createdAt: validated.at,
      });
    }

    const eventId = annotationLinkedEventId({ annotationId: validated.annotationId, linkId: validated.id });
    if (!this.events.some((event) => event.id === eventId)) {
      this.events.push({
        id: eventId,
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
        createdAt: validated.at,
      });
    }

    return outcome;
  }

  async listLinks(annotationId, { limit = 20 } = {}) {
    const bounded = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(Math.trunc(Number(limit)), 100) : 20;
    return [...this.links.values()]
      .filter((link) => link.annotationId === annotationId)
      .sort(
        (left, right) =>
          new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime() ||
          String(left.id).localeCompare(String(right.id)),
      )
      .slice(0, bounded);
  }

  async listLinksForAnnotations(annotationIds = [], { limit = 500 } = {}) {
    const ids = new Set((annotationIds ?? []).map((id) => String(id)).filter(Boolean));
    if (ids.size === 0) return [];
    const bounded = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(Math.trunc(Number(limit)), 500) : 500;
    return [...this.links.values()]
      .filter((link) => ids.has(link.annotationId))
      .sort(
        (left, right) =>
          String(left.annotationId).localeCompare(String(right.annotationId)) ||
          new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime() ||
          String(left.id).localeCompare(String(right.id)),
      )
      .slice(0, bounded);
  }

  async listByDocument(documentId) {
    return [...this.rows.values()]
      .filter((row) => row.documentId === documentId)
      .sort((left, right) => priorityRank(left.priority) - priorityRank(right.priority) || left.createdAt - right.createdAt);
  }

  /**
   * The rows a reader may see in a space: analyzed version only, never superseded, never on a
   * trashed page. Mirrors the SQL join, and is the one place the memory repo applies the rules.
   */
  async visibleFindings(spaceKey) {
    if (!spaceKey) throw new TypeError('visibleFindings needs a spaceKey');
    if (!this.documentRepository) {
      throw new Error('InMemoryAnnotationRepository needs a documentRepository to search by space');
    }

    const documents = await this.documentRepository.listBySpace(spaceKey, { limit: 500 });
    const findings = [];

    for (const document of documents) {
      if (!Number.isInteger(document.analyzedVersion)) continue;
      for (const row of this.rows.values()) {
        if (row.documentId !== document.documentId) continue;
        if (row.versionNumber !== document.analyzedVersion) continue;
        if (row.status === 'superseded') continue;
        findings.push({
          ...row,
          documentTitle: document.title ?? null,
          spaceKey,
          documentCurrentVersion: document.currentVersion ?? null,
          documentAnalyzedVersion: document.analyzedVersion ?? null,
          documentIndexState: document.indexState ?? null,
          documentUpdatedAt: document.updatedAt ?? null,
          documentLabels: Array.isArray(document.labels) ? document.labels : [],
        });
      }
    }

    return findings;
  }

  async searchBySpace(spaceKey, { category = null, priority = null, status = null, limit = 20, offset = 0 } = {}) {
    if (!spaceKey) throw new TypeError('searchBySpace needs a spaceKey');

    const findings = (await this.visibleFindings(spaceKey)).filter(
      (row) =>
        (!category || row.category === category) &&
        (!priority || row.priority === priority) &&
        (!status ||
          (status === 'needs_verification'
            ? row.status === 'needs_verification' || row.status === 'inferred'
            : row.status === status)),
    );

    const timeOf = (row) => (row.createdAt instanceof Date ? row.createdAt.getTime() : new Date(row.createdAt).getTime());
    const bounded = Math.min(Math.max(Math.trunc(Number(limit)) || 20, 1), 50);
    const start = Math.max(0, Math.trunc(Number(offset)) || 0);
    return findings
      .sort(
        (left, right) =>
          priorityRank(left.priority) - priorityRank(right.priority) ||
          timeOf(left) - timeOf(right) ||
          String(left.id).localeCompare(String(right.id)),
      )
      .slice(start, start + bounded);
  }

  async recordVerdict(id, { status, actorAccountId, at }) {
    const row = this.rows.get(id);
    if (!row) throw new Error(`Cannot record a verdict for unknown annotation ${id}`);
    if (row.status === status) return 'unchanged';

    this.rows.set(id, { ...row, status });
    this.events.push({ annotationId: id, eventType: status, actorAccountId, at });
    return 'changed';
  }

  async supersede(previousId, nextId, { at, reason = null, changeKind = null, changedAtVersion = null } = {}) {
    const row = this.rows.get(previousId);
    if (!row || row.status === 'superseded') return false;

    this.rows.set(previousId, {
      ...row,
      status: 'superseded',
      supersededBy: nextId,
      changeKind,
      changedAtVersion,
    });
    this.events.push({
      annotationId: previousId,
      eventType: 'superseded',
      at,
      payload: { supersededBy: nextId, reason, changeKind, changedAtVersion },
    });
    return true;
  }

  async retire(id, { at, reason = null, changeKind = null, changedAtVersion = null } = {}) {
    return this.supersede(id, null, { at, reason, changeKind, changedAtVersion });
  }

  /** Same rows and order as the SQL RECENT_DRIFT: latest analysed version only. */
  async recentDrift(spaceKey, { limit = 20, documentIds = null } = {}) {
    if (!spaceKey) throw new TypeError('recentDrift needs a spaceKey');
    if (!this.documentRepository) {
      throw new Error('InMemoryAnnotationRepository needs a documentRepository to read drift by space');
    }
    documentIds = documentIds === null || documentIds === undefined ? null : new Set(documentIds.map(String));
    if (documentIds !== null && documentIds.size === 0) return [];

    const documents = await this.documentRepository.listBySpace(spaceKey, { limit: 500 });
    const rows = [];

    for (const document of documents) {
      if (!Number.isInteger(document.analyzedVersion)) continue;
      if (document.indexState === 'trashed') continue;
      if (documentIds !== null && !documentIds.has(document.documentId)) continue;

      for (const row of this.rows.values()) {
        if (row.documentId !== document.documentId) continue;
        if (!['added', 'removed', 'unflagged'].includes(row.changeKind)) continue;
        if (row.changedAtVersion !== document.analyzedVersion) continue;
        rows.push({
          id: row.id,
          documentId: row.documentId,
          documentTitle: document.title ?? null,
          spaceKey,
          category: row.category,
          priority: row.priority,
          quoteExcerpt: row.quoteExcerpt,
          changeKind: row.changeKind,
          changedAtVersion: row.changedAtVersion,
          status: row.status,
          documentLabels: Array.isArray(document.labels) ? document.labels : [],
          lastAnalyzedAt: document.lastAnalyzedAt ?? null,
        });
      }
    }

    return rows
      .sort(
        (left, right) =>
          right.changedAtVersion - left.changedAtVersion ||
          priorityRank(left.priority) - priorityRank(right.priority) ||
          String(left.id).localeCompare(String(right.id)),
      )
      .slice(0, Math.min(Math.trunc(Number(limit)) || 20, 500));
  }

  async listEvents(annotationId) {
    return this.events.filter((event) => event.annotationId === annotationId);
  }

  /** Same folding as the SQL COUNT_BY_SPACE, over the same visibility rules as searchBySpace. */
  async countBySpace(spaceKey, { documentIds = null } = {}) {
    let findings = await this.visibleFindings(spaceKey);
    if (documentIds !== null && documentIds !== undefined) {
      const allowed = new Set(documentIds.map(String));
      findings = findings.filter((row) => allowed.has(row.documentId));
    }
    const byPriority = {};
    const byCategory = {};
    const byStatus = {};

    for (const row of findings) {
      byPriority[row.priority] = (byPriority[row.priority] ?? 0) + 1;
      byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    }

    return { byPriority, byCategory, byStatus, total: findings.length };
  }

  async countByDocumentInSpace(spaceKey, { limit = 10, documentIds = null } = {}) {
    let findings = await this.visibleFindings(spaceKey);
    if (documentIds !== null && documentIds !== undefined) {
      const allowed = new Set(documentIds.map(String));
      findings = findings.filter((row) => allowed.has(row.documentId));
    }
    const rollup = new Map();

    for (const row of findings) {
      if (row.status === 'rejected' || row.status === 'resolved') continue;
      const entry = rollup.get(row.documentId) ?? {
        documentId: row.documentId,
        documentTitle: row.documentTitle ?? null,
        // Same shape as the SQL rollup: the dashboard marks a finding whose page has moved on.
        currentVersion: this.documentRepository?.rows?.get(row.documentId)?.currentVersion ?? null,
        total: 0,
        critical: 0,
        high: 0,
        needsVerification: 0,
      };
      entry.total += 1;
      if (row.priority === 'critical') entry.critical += 1;
      if (row.priority === 'high') entry.high += 1;
      if (['needs_verification', 'inferred', 'needs_reverification'].includes(row.status)) entry.needsVerification += 1;
      rollup.set(row.documentId, entry);
    }

    return [...rollup.values()]
      .sort(
        (left, right) =>
          right.critical - left.critical ||
          right.high - left.high ||
          right.total - left.total ||
          left.documentId.localeCompare(right.documentId),
      )
      .slice(0, Math.min(Math.max(Number(limit) || 10, 1), 500));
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

  async listDocumentIds(spaceKey, { after = '', limit = 500, updatedBefore = null } = {}) {
    return [...this.rows.values()]
      .filter(
        (row) =>
          row.spaceKey === spaceKey &&
          row.indexState !== 'trashed' &&
          row.documentId > after &&
          (!updatedBefore || (row.updatedAt instanceof Date && row.updatedAt < updatedBefore)),
      )
      .map((row) => row.documentId)
      .sort()
      .slice(0, limit);
  }

  async setLabels(documentId, { labels }) {
    const row = this.rows.get(documentId);
    if (row) row.labels = Array.isArray(labels) ? [...labels] : null;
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

  async coverageBySpace(spaceKey) {
    const coverage = { live: 0, analyzed: 0, stale: 0, unanalyzed: 0, indexing: 0, trashed: 0 };

    for (const row of this.rows.values()) {
      if (row.spaceKey !== spaceKey) continue;
      if (row.indexState === 'trashed') {
        coverage.trashed += 1;
        continue;
      }
      coverage.live += 1;
      if (row.indexState === 'indexing') coverage.indexing += 1;
      if (row.analyzedVersion === null || row.analyzedVersion === undefined) coverage.unanalyzed += 1;
      else if (Number(row.currentVersion) > Number(row.analyzedVersion)) coverage.stale += 1;
      else coverage.analyzed += 1;
    }

    return coverage;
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

  async delete(key) {
    this.values.delete(key);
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

    // Same retention window as the SQL ledger: last RETAINED_VERSIONS versions keep text rows.
    const pruneBefore = versionNumber - (RETAINED_VERSIONS - 1);
    if (pruneBefore > 0) {
      for (const store of [this.blocks, this.links]) {
        for (const key of [...store.keys()]) {
          const separator = key.lastIndexOf(':');
          if (key.slice(0, separator) === documentId && Number(key.slice(separator + 1)) < pruneBefore) {
            store.delete(key);
          }
        }
      }
    }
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

  async tokensBySpaceForDay({ dayStart } = {}) {
    const start = startOfUtcDay(assertInstant(dayStart, 'tokensBySpaceForDay dayStart'));
    const end = new Date(start.getTime() + 86_400_000);
    const totals = {};

    for (const row of this.rows.values()) {
      if (row.windowHour < start || row.windowHour >= end) continue;
      let rowSpace = row.spaceKey ?? null;
      if (!rowSpace && this.documentRepository && row.documentId) {
        rowSpace = (await this.documentRepository.findById(row.documentId))?.spaceKey ?? null;
      }
      if (!rowSpace) continue;
      totals[rowSpace] = (totals[rowSpace] ?? 0) + row.tokensIn + row.tokensOut;
    }
    return totals;
  }
}
