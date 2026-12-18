import { priorityRank } from '../../core/taxonomy.js';
import { AnnotationRepository } from '../../ports/annotation-repository.js';
import { ConfigRepository } from '../../ports/config-repository.js';
import { DocumentRepository } from '../../ports/document-repository.js';
import { JobRepository } from '../../ports/job-repository.js';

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

  async listBySpace(spaceKey) {
    return [...this.rows.values()].filter((row) => row.spaceKey === spaceKey);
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
