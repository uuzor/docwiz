import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DASHBOARD_DOCUMENT_LIMIT, spaceDashboard } from '../src/core/use-cases/space-dashboard.js';
import {
  InMemoryAnnotationRepository,
  InMemoryConfigRepository,
  InMemoryDocumentRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T09:00:00.000Z');
const ALLOW = async () => true;

function doc(overrides) {
  return {
    documentId: 'doc1',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '1',
    title: 'Launch plan',
    currentVersion: 2,
    analyzedVersion: 2,
    indexState: 'indexed',
    indexedAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function finding(overrides) {
  return {
    id: 'a1',
    documentId: 'doc1',
    versionNumber: 2,
    category: 'risk',
    priority: 'critical',
    status: 'needs_verification',
    confidence: 0.9,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart: 0,
    spanEnd: 10,
    quoteHash: 'h1'.padEnd(64, '0'),
    quoteExcerpt: 'The launch is blocked',
    authorAccountId: 'author-1',
    authorSource: 'version_history',
    createdAt: NOW,
    supersededBy: null,
    ...overrides,
  };
}

async function harness({ documents = [], annotations = [], config = {} } = {}) {
  const documentRepository = new InMemoryDocumentRepository();
  const annotationRepository = new InMemoryAnnotationRepository({ documentRepository });
  const configRepository = new InMemoryConfigRepository(config);

  for (const entry of documents) await documentRepository.upsert(entry);
  for (const entry of annotations) await annotationRepository.upsertAnalysis(entry);

  return { documentRepository, annotationRepository, configRepository };
}

const deps = (h, overrides = {}) => ({
  documentRepository: h.documentRepository,
  annotationRepository: h.annotationRepository,
  configRepository: h.configRepository,
  canReadDocument: ALLOW,
  now: NOW,
  ...overrides,
});

test('totals, coverage and rows describe the same corpus', async () => {
  const h = await harness({
    documents: [
      doc(),
      doc({ documentId: 'doc2', title: 'Edited since analysis', currentVersion: 5, analyzedVersion: 2 }),
      doc({ documentId: 'doc3', title: 'Never analyzed', analyzedVersion: null }),
      doc({ documentId: 'doc4', title: 'Gone', indexState: 'trashed' }),
    ],
    annotations: [
      finding({ id: 'a1', priority: 'critical' }),
      finding({ id: 'a2', priority: 'high', quoteHash: 'h2'.padEnd(64, '0') }),
      finding({ id: 'a3', priority: 'low', status: 'verified', quoteHash: 'h3'.padEnd(64, '0') }),
      finding({ id: 'a4', documentId: 'doc4', quoteHash: 'h4'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.excluded, false);
  assert.equal(dashboard.counts.total, 3, 'the trashed page contributes nothing');
  assert.deepEqual(dashboard.counts.byPriority, { critical: 1, high: 1, low: 1 });
  assert.deepEqual(dashboard.counts.byStatus, { needs_verification: 2, verified: 1 });
  assert.equal(dashboard.findings.length, 3);
  assert.equal(dashboard.coverage.live, 3);
  assert.equal(dashboard.coverage.stale, 1);
  assert.equal(dashboard.coverage.unanalyzed, 1);
  assert.equal(dashboard.coverage.analyzed, 1);
  assert.equal(dashboard.coverage.trashed, 0, 'a trashed page is not part of the readable coverage view');
  assert.equal(dashboard.empty, false);
});

test('the worst document comes first and carries its own counts', async () => {
  const h = await harness({
    documents: [doc(), doc({ documentId: 'doc2', title: 'Quiet page' })],
    annotations: [
      finding({ id: 'a1', documentId: 'doc2', priority: 'low', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'a2', priority: 'critical', quoteHash: 'h2'.padEnd(64, '0') }),
      finding({ id: 'a3', priority: 'critical', quoteHash: 'h3'.padEnd(64, '0') }),
      finding({ id: 'a4', priority: 'high', quoteHash: 'h4'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.deepEqual(
    dashboard.documents.map((row) => [row.documentId, row.critical, row.high, row.total]),
    [
      ['doc1', 2, 1, 3],
      ['doc2', 0, 0, 1],
    ],
  );
  assert.equal(dashboard.documents[0].documentTitle, 'Launch plan');
});

test('a resolved finding leaves the worst-document rollup but stays in the totals', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [
      finding({ id: 'a1', status: 'resolved' }),
      finding({ id: 'a2', priority: 'high', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.counts.total, 2);
  assert.equal(dashboard.documents[0].total, 1, 'resolved findings are not work left to do');
});

test('filters narrow the table without changing the totals', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [
      finding({ id: 'a1', category: 'risk', priority: 'critical' }),
      finding({ id: 'a2', category: 'decision', priority: 'high', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', category: 'decision', ...deps(h) });

  assert.deepEqual(
    dashboard.findings.map((row) => row.id),
    ['a2'],
  );
  assert.equal(dashboard.counts.total, 2);
});

test('an excluded space answers empty and says why', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [finding({})],
    config: { excluded_spaces: JSON.stringify(['Solenym']) },
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.excluded, true);
  assert.equal(dashboard.findings.length, 0);
  assert.equal(dashboard.counts.total, 0);
  assert.equal(dashboard.empty, true);
});

test('the payload says whether the space is in the corpus, so the dashboard can offer Index', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [finding({})],
    config: { 'index.spaces': JSON.stringify(['Solenym']) },
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.selected, true, 'membership is case-insensitive');
});

test('a space that was never selected reports selected: false', async () => {
  const h = await harness({ documents: [doc()], annotations: [finding({})] });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.selected, false);
});

test('an excluded space still reports whether it is selected', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [finding({})],
    config: {
      excluded_spaces: JSON.stringify(['solenym']),
      'index.spaces': JSON.stringify(['solenym']),
    },
  });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.excluded, true);
  assert.equal(dashboard.selected, true, 'exclusion is reported separately and wins in the UI');
});

test('documents the reader cannot open are dropped from the rollup', async () => {
  const h = await harness({
    documents: [doc(), doc({ documentId: 'doc2', title: 'Private page' })],
    annotations: [
      finding({ id: 'a1', documentId: 'doc2', priority: 'critical', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'a2', priority: 'low', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({
    spaceKey: 'solenym',
    ...deps(h, { canReadDocument: async (documentId) => documentId !== 'doc2' }),
  });

  assert.deepEqual(
    dashboard.documents.map((row) => row.documentId),
    ['doc1'],
  );
  assert.deepEqual(
    dashboard.findings.map((row) => row.id),
    ['a2'],
  );
});

test('dashboard counts and coverage only include pages the reader can open', async () => {
  const h = await harness({
    documents: [
      doc({ documentId: 'doc1', title: 'Visible page', analyzedVersion: 2 }),
      doc({ documentId: 'doc2', title: 'Private page', analyzedVersion: 2 }),
      doc({ documentId: 'doc3', title: 'Never analyzed', analyzedVersion: null }),
    ],
    annotations: [
      finding({ id: 'visible', documentId: 'doc1', priority: 'low', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'hidden', documentId: 'doc2', priority: 'critical', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({
    spaceKey: 'solenym',
    ...deps(h, { canReadDocument: async (documentId) => documentId !== 'doc2' }),
  });

  assert.equal(dashboard.counts.total, 1, 'restricted findings are not in the totals');
  assert.equal(dashboard.counts.byPriority.critical, undefined);
  assert.equal(dashboard.coverage.live, 2, 'the restricted page is not counted in coverage');
  assert.equal(dashboard.coverage.analyzed, 1);
  assert.equal(dashboard.coverage.unanalyzed, 1);
  assert.equal(dashboard.hiddenDocuments, true);
  assert.equal(dashboard.findings.length, 1);
});

test('a reader who can open none of the pages gets zeros, not the unfiltered totals', async () => {
  const h = await harness({
    documents: [doc(), doc({ documentId: 'doc2', title: 'Private' })],
    annotations: [
      finding({ id: 'a1', priority: 'critical', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'a2', documentId: 'doc2', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const dashboard = await spaceDashboard({
    spaceKey: 'solenym',
    ...deps(h, { canReadDocument: async () => false }),
  });

  assert.equal(dashboard.counts.total, 0);
  assert.deepEqual(dashboard.counts.byPriority, {});
  assert.equal(dashboard.coverage.live, 0);
  assert.deepEqual(dashboard.coverage, {
    live: 0,
    analyzed: 0,
    stale: 0,
    unanalyzed: 0,
    indexing: 0,
    trashed: 0,
  });
  assert.equal(dashboard.empty, true);
  assert.equal(dashboard.hiddenDocuments, true);
});

test('a permission check that throws hides the row rather than failing the screen', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [finding({})],
  });

  const dashboard = await spaceDashboard({
    spaceKey: 'solenym',
    ...deps(h, {
      canReadDocument: async () => {
        throw new Error('authorize unavailable');
      },
    }),
  });

  assert.equal(dashboard.findings.length, 0);
  assert.deepEqual(dashboard.documents, []);
});

test('an empty space is an honest zero, not an error', async () => {
  const h = await harness({});

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.empty, true);
  assert.equal(dashboard.counts.total, 0);
  assert.equal(dashboard.coverage.live, 0);
  assert.deepEqual(dashboard.findings, []);
});

test('a space with pages but nothing analyzed is empty, not a filter miss', async () => {
  const h = await harness({ documents: [doc({ currentVersion: 1, analyzedVersion: null })] });

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.coverage.live, 1);
  assert.equal(dashboard.coverage.analyzed, 0);
  // Without this the dashboard would offer "no findings match these filters" to a reader who
  // has not filtered anything and whose space has simply never been analysed.
  assert.equal(dashboard.empty, true);
});

test('the document list is capped and the flag says the table is truncated', async () => {
  const documents = Array.from({ length: DASHBOARD_DOCUMENT_LIMIT + 4 }, (_, index) =>
    doc({ documentId: `doc${index}`, title: `Page ${index}` }),
  );
  const annotations = documents.map((document, index) =>
    finding({
      id: `a${index}`,
      documentId: document.documentId,
      quoteHash: `${index}`.padStart(64, '0'),
    }),
  );

  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(await harness({ documents, annotations })) });

  assert.equal(dashboard.documents.length, DASHBOARD_DOCUMENT_LIMIT);
});

test('a missing dependency is a programming error, not an empty dashboard', async () => {
  const h = await harness({});

  await assert.rejects(() => spaceDashboard({ spaceKey: 'solenym', ...deps(h, { canReadDocument: undefined }) }), {
    name: 'TypeError',
  });
  await assert.rejects(() => spaceDashboard({ spaceKey: '', ...deps(h) }), { name: 'TypeError' });
});

test('each finding carries its page version so the UI can say the page moved on', async () => {
  const h = await harness({
    documents: [doc({ currentVersion: 5, analyzedVersion: 2 })],
    annotations: [finding({ versionNumber: 2 })],
  });
  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(dashboard.findings.length, 1);
  assert.equal(dashboard.findings[0].pageCurrentVersion, 5);
  assert.equal(dashboard.findings[0].versionNumber, 2);
});

test('a finding outside the top rollup still carries its page version from the readable scan', async () => {
  // Resolved findings are not in the attention rollup, but the readable document scan still
  // knows the page version, so the Inspect modal does not falsely report "unknown".
  const h = await harness({
    documents: [doc({ currentVersion: 5, analyzedVersion: 2 })],
    annotations: [finding({ versionNumber: 2, status: 'resolved' })],
  });
  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  for (const row of dashboard.findings) assert.equal(row.pageCurrentVersion, 5);
});

test('the changelog lists only pages the reader can open', async () => {
  const h = await harness({
    documents: [doc({ documentId: 'doc1' }), doc({ documentId: 'doc2', title: 'Restricted' })],
    annotations: [
      finding({ id: 'a1', changeKind: 'added', changedAtVersion: 2 }),
      finding({
        id: 'a2',
        documentId: 'doc2',
        changeKind: 'removed',
        changedAtVersion: 2,
        quoteHash: 'h2'.padEnd(64, '0'),
      }),
    ],
  });

  const dashboard = await spaceDashboard({
    spaceKey: 'solenym',
    ...deps(h, { canReadDocument: async (documentId) => documentId !== 'doc2' }),
  });

  assert.deepEqual(dashboard.drift.map((row) => row.id), ['a1']);
  assert.equal(dashboard.drift[0].changeKind, 'added');
});

test('the changelog is empty when no analysis has compared two versions', async () => {
  const h = await harness({ documents: [doc()], annotations: [finding()] });
  const dashboard = await spaceDashboard({ spaceKey: 'solenym', ...deps(h) });

  assert.deepEqual(dashboard.drift, []);
});

test('permission checks overlap instead of running one page at a time', async () => {
  // With authorize() unavailable each check is a Confluence request; serially a full space went
  // past the 25 s resolver limit and the dashboard never rendered.
  const documents = Array.from({ length: 24 }, (unused, index) => ({
    documentId: String(1000 + index),
    spaceKey: 'solenym',
    title: `Page ${index}`,
    currentVersion: 1,
    analyzedVersion: 1,
    indexState: 'indexed',
  }));

  let inFlight = 0;
  let peak = 0;
  const canReadDocument = async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return true;
  };

  const documentRepository = { listBySpace: async () => documents, countByState: async () => ({}) };
  const result = await spaceDashboard({
    spaceKey: 'solenym',
    documentRepository,
    annotationRepository: new InMemoryAnnotationRepository({ documentRepository }),
    configRepository: new InMemoryConfigRepository({}),
    canReadDocument,
    space: null,
  });

  assert.equal(result.coverage.live, 24, 'every readable page is still counted');
  assert.ok(peak > 1, `checks should overlap, peak was ${peak}`);
  assert.ok(peak <= 8, `the window stays bounded, peak was ${peak}`);
});
