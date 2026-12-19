import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DIGEST_FINDINGS_PER_PAGE, attentionDigest, digestFromDashboard } from '../src/core/use-cases/attention-digest.js';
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
    lastAnalyzedAt: new Date('2026-12-17T09:00:00.000Z'),
    updatedAt: NOW,
    labels: [],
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

test('the digest groups unresolved findings by page, worst page first', async () => {
  const h = await harness({
    documents: [doc({ documentId: 'doc1', title: 'Launch plan' }), doc({ documentId: 'doc2', title: 'Budget' })],
    annotations: [
      finding({ id: 'a1', documentId: 'doc1', priority: 'high', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'a2', documentId: 'doc2', priority: 'critical', quoteHash: 'h2'.padEnd(64, '0') }),
      finding({ id: 'a3', documentId: 'doc2', priority: 'critical', quoteHash: 'h3'.padEnd(64, '0') }),
    ],
  });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(digest.excluded, false);
  assert.deepEqual(
    digest.pages.map((page) => page.title),
    ['Budget', 'Launch plan'],
    'two critical findings outrank one high finding',
  );
  assert.equal(digest.summary.critical, 2);
  assert.equal(digest.summary.high, 1);
  assert.equal(digest.summary.unresolved, 3);
  assert.match(digest.headline, /^solenym: 2 pages need attention, 2 critical, 1 high/);
});

test('findings inside a page are ordered by priority, and each carries what a reader needs', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [
      finding({ id: 'low', priority: 'low', quoteHash: 'h1'.padEnd(64, '0'), quoteExcerpt: 'minor' }),
      finding({ id: 'crit', priority: 'critical', quoteHash: 'h2'.padEnd(64, '0'), reason: 'blocks launch' }),
      finding({ id: 'med', priority: 'medium', quoteHash: 'h3'.padEnd(64, '0') }),
    ],
  });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.deepEqual(
    digest.pages[0].findings.map((entry) => entry.id),
    ['crit', 'med', 'low'],
  );
  assert.equal(digest.pages[0].findings[0].reason, 'blocks launch');
  assert.equal(digest.pages[0].counts.total, 3);
});

test('resolved and rejected findings are not "what needs attention"', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [
      finding({ id: 'open', status: 'needs_verification', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'done', status: 'resolved', quoteHash: 'h2'.padEnd(64, '0') }),
      finding({ id: 'no', status: 'rejected', quoteHash: 'h3'.padEnd(64, '0') }),
    ],
  });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.deepEqual(
    digest.pages[0].findings.map((entry) => entry.id),
    ['open'],
  );
});

test('the page sensitivity travels with the group, from its labels', async () => {
  const h = await harness({
    documents: [doc({ labels: ['pii', 'draft'] })],
    annotations: [finding()],
  });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.deepEqual(digest.pages[0].sensitivity, { level: 'pii', label: 'pii' });
});

test('the week window keeps changes analysed inside it and drops older ones', async () => {
  const h = await harness({
    documents: [doc({ documentId: 'doc1', lastAnalyzedAt: new Date('2026-12-17T09:00:00.000Z') })],
    annotations: [
      finding({ id: 'recent', changeKind: 'added', changedAtVersion: 2, quoteHash: 'h1'.padEnd(64, '0') }),
    ],
  });

  const inWindow = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });
  assert.equal(inWindow.changed.length, 1);
  assert.equal(inWindow.changed[0].changeKind, 'added');

  const afterTheChange = await attentionDigest({
    spaceKey: 'solenym',
    since: '2026-12-18T00:00:00.000Z',
    ...deps(h),
  });
  assert.equal(afterTheChange.changed.length, 0, 'a change analysed before the window is not this week');
});

test('a page the reader cannot open contributes nothing at all', async () => {
  const h = await harness({
    documents: [doc({ documentId: 'doc1' }), doc({ documentId: 'doc2', title: 'Restricted' })],
    annotations: [
      finding({ id: 'a1', documentId: 'doc1', priority: 'high', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'a2', documentId: 'doc2', priority: 'critical', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const digest = await attentionDigest({
    spaceKey: 'solenym',
    ...deps(h, { canReadDocument: async (documentId) => documentId !== 'doc2' }),
  });

  assert.deepEqual(
    digest.pages.map((page) => page.documentId),
    ['doc1'],
  );
  assert.equal(digest.summary.critical, 0, 'the denied page must not be counted either');
});

test('an excluded space is answered in words, not with an error or a number', async () => {
  const h = await harness({ config: { excluded_spaces: JSON.stringify(['Solenym']) } });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(digest.excluded, true);
  assert.deepEqual(digest.pages, []);
  assert.match(digest.headline, /excluded/);
});

test('a page with more findings than the digest shows says so', async () => {
  const annotations = Array.from({ length: DIGEST_FINDINGS_PER_PAGE + 2 }, (_, index) =>
    finding({ id: `a${index}`, quoteHash: `h${index}`.padEnd(64, '0') }),
  );
  const h = await harness({ documents: [doc()], annotations });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(digest.pages[0].findings.length, DIGEST_FINDINGS_PER_PAGE);
  assert.equal(digest.pages[0].findingsTruncated, true);
  assert.equal(digest.pages[0].counts.total, DIGEST_FINDINGS_PER_PAGE + 2, 'the count is the real one');
});

test('a digest capped at the page limit says the count is a lower bound', async () => {
  const documents = Array.from({ length: 12 }, (_, index) => doc({ documentId: `doc${index}`, title: `Page ${index}` }));
  const annotations = documents.map((document, index) =>
    finding({
      id: `a${index}`,
      documentId: document.documentId,
      priority: index === 0 ? 'critical' : 'high',
      quoteHash: `${index}`.padStart(64, '0'),
    }),
  );
  const h = await harness({ documents, annotations });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(digest.pages.length, 10);
  assert.equal(digest.truncated.pages, true);
  assert.match(digest.headline, /10 pages \(at least\) need attention/);
});

test('the dashboard can build the same digest from an already-loaded dashboard', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [finding()],
  });
  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });
  const fromDashboard = digestFromDashboard({
    dashboard: await (await import('../src/core/use-cases/space-dashboard.js')).spaceDashboard({
      spaceKey: 'solenym',
      ...deps(h),
    }),
    spaceKey: 'solenym',
    now: NOW,
  });

  assert.deepEqual(fromDashboard, digest);
});

test('an empty space says nothing needs attention instead of inventing work', async () => {
  const h = await harness({ documents: [doc()], annotations: [] });

  const digest = await attentionDigest({ spaceKey: 'solenym', ...deps(h) });

  assert.deepEqual(digest.pages, []);
  assert.match(digest.headline, /nothing needs attention/);
});

test('the digest refuses a space key it cannot answer for', async () => {
  const h = await harness();
  await assert.rejects(() => attentionDigest({ spaceKey: '  ', ...deps(h) }), /needs a spaceKey/);
  await assert.rejects(
    () => attentionDigest({ spaceKey: 'solenym', since: 'not-a-date', ...deps(h) }),
    /since must be a date/,
  );
});
