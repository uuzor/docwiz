import assert from 'node:assert/strict';
import { test } from 'node:test';

import { searchFindings } from '../src/core/use-cases/search-findings.js';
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
    status: 'inferred',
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

function seedCorpus() {
  return harness({
    documents: [
      doc(),
      doc({ documentId: 'doc2', title: 'Deleted page', analyzedVersion: 1, indexState: 'trashed' }),
      doc({ documentId: 'doc3', spaceKey: 'other', title: 'Other space', analyzedVersion: 1 }),
      doc({ documentId: 'doc4', title: 'Pending page', analyzedVersion: null }),
    ],
    annotations: [
      finding({ id: 'a1', category: 'risk', priority: 'critical' }),
      finding({ id: 'a2', category: 'decision', priority: 'high', quoteHash: 'h2'.padEnd(64, '0') }),
      finding({ id: 'a3', category: 'risk', priority: 'critical', status: 'superseded', quoteHash: 'h3'.padEnd(64, '0') }),
      finding({ id: 'a4', versionNumber: 1, category: 'risk', priority: 'critical', quoteHash: 'h4'.padEnd(64, '0') }),
      finding({ id: 'a5', documentId: 'doc2', versionNumber: 1, quoteHash: 'h5'.padEnd(64, '0') }),
      finding({ id: 'a6', documentId: 'doc3', versionNumber: 1, quoteHash: 'h6'.padEnd(64, '0') }),
      finding({ id: 'a7', documentId: 'doc4', versionNumber: 1, quoteHash: 'h7'.padEnd(64, '0') }),
    ],
  });
}

test('a verified finding carries the person who verified it, not just a status', async () => {
  const h = await harness({ documents: [doc()], annotations: [finding()] });
  await h.annotationRepository.recordVerdict('a1', { status: 'verified', actorAccountId: 'user-42', at: NOW });

  const result = await searchFindings({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(result.findings[0].status, 'verified');
  assert.equal(result.findings[0].verifierAccountId, 'user-42');
  assert.equal(result.findings[0].verifiedAt, NOW.toISOString());
});

test('a machine status has no verifier rather than a guessed one', async () => {
  const h = await harness({ documents: [doc()], annotations: [finding()] });

  const result = await searchFindings({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(result.findings[0].status, 'inferred');
  assert.equal(result.findings[0].verifierAccountId, null);
  assert.equal(result.findings[0].verifiedAt, null);
});

const deps = (h, overrides = {}) => ({
  annotationRepository: h.annotationRepository,
  configRepository: h.configRepository,
  canReadDocument: ALLOW,
  ...overrides,
});

test('search returns only the analyzed version of active documents, most severe first', async () => {
  const h = await seedCorpus();

  const result = await searchFindings({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(result.spaceKey, 'solenym');
  assert.equal(result.excluded, false);
  assert.equal(result.count, 2);
  assert.deepEqual(
    result.findings.map((entry) => entry.id),
    ['a1', 'a2'],
    'superseded, old-version, trashed, other-space and never-analyzed rows are all excluded',
  );
  assert.equal(result.findings[0].documentTitle, 'Launch plan');
  assert.equal(result.findings[0].spaceKey, 'solenym');
  assert.equal(result.findings[0].createdAt, NOW.toISOString());
  assert.equal(result.findings[0].analyzedVersion, 2);
  assert.equal(result.findings[0].currentVersion, 2);
  assert.equal(result.findings[0].pageChanged, false);
});

test('a finding on a page edited after analysis reports pageChanged and both versions', async () => {
  const h = await harness({
    documents: [doc({ currentVersion: 3, analyzedVersion: 2 })],
    annotations: [finding({ id: 'a1', versionNumber: 2 })],
  });

  const result = await searchFindings({ spaceKey: 'solenym', ...deps(h) });

  assert.equal(result.findings[0].analyzedVersion, 2);
  assert.equal(result.findings[0].currentVersion, 3);
  assert.equal(result.findings[0].pageChanged, true);
});

test('category and priority filters narrow the result; invalid values are rejected', async () => {
  const h = await seedCorpus();

  const risk = await searchFindings({ spaceKey: 'solenym', category: 'risk', ...deps(h) });
  assert.deepEqual(risk.findings.map((entry) => entry.id), ['a1']);

  const high = await searchFindings({ spaceKey: 'solenym', priority: 'HIGH', ...deps(h) });
  assert.deepEqual(high.findings.map((entry) => entry.id), ['a2']);

  await assert.rejects(() => searchFindings({ spaceKey: 'solenym', category: 'nonsense', ...deps(h) }), /category/);
  await assert.rejects(() => searchFindings({ spaceKey: 'solenym', priority: 'urgent', ...deps(h) }), /priority/);
  await assert.rejects(() => searchFindings({ spaceKey: '', ...deps(h) }), /spaceKey/);
});

test('the candidate query is hard-capped at 50 and the requested limit is applied after authorisation', async () => {
  const h = await seedCorpus();
  const seen = [];
  const wrapped = {
    searchBySpace: async (spaceKey, options) => {
      seen.push(options.limit);
      return h.annotationRepository.searchBySpace(spaceKey, options);
    },
  };

  const all = await searchFindings({ spaceKey: 'solenym', limit: 9999, ...deps(h, { annotationRepository: wrapped }) });
  const one = await searchFindings({ spaceKey: 'solenym', limit: '1', ...deps(h, { annotationRepository: wrapped }) });
  const fallback = await searchFindings({
    spaceKey: 'solenym',
    limit: 'not a number',
    ...deps(h, { annotationRepository: wrapped }),
  });

  assert.deepEqual(seen, [50, 50, 50], 'every query asks for at most the candidate cap');
  assert.equal(all.count, 2);
  assert.equal(one.count, 1);
  assert.deepEqual(one.findings.map((entry) => entry.id), ['a1']);
  assert.equal(fallback.count, 2, 'bad limit falls back to the default 20');
});

test('each candidate document is authorized once, and an unreadable one is filtered out', async () => {
  const h = await seedCorpus();
  const checked = [];

  const result = await searchFindings({
    spaceKey: 'solenym',
    ...deps(h, {
      canReadDocument: async (documentId) => {
        checked.push(documentId);
        return false;
      },
    }),
  });

  assert.equal(result.count, 0);
  assert.deepEqual(checked, ['doc1'], 'permission checked once per distinct document, not per finding');
});

test('an unreadable page does not hide a readable page behind it', async () => {
  const h = await harness({
    documents: [doc(), doc({ documentId: 'doc5', title: 'Readable policy', analyzedVersion: 1 })],
    annotations: [
      finding({ id: 'a1', category: 'risk', priority: 'critical' }),
      finding({
        id: 'a8',
        documentId: 'doc5',
        versionNumber: 1,
        category: 'decision',
        priority: 'medium',
        quoteHash: 'h8'.padEnd(64, '0'),
      }),
    ],
  });

  const result = await searchFindings({
    spaceKey: 'solenym',
    ...deps(h, { canReadDocument: async (documentId) => documentId === 'doc5' }),
  });

  assert.deepEqual(result.findings.map((entry) => entry.id), ['a8']);
});

test('authorization failures fail closed', async () => {
  const h = await seedCorpus();
  const result = await searchFindings({
    spaceKey: 'solenym',
    ...deps(h, {
      canReadDocument: async () => {
        throw new Error('authorize unavailable');
      },
    }),
  });

  assert.equal(result.count, 0);
});

test('an excluded space answers with nothing instead of an error, before any query or check', async () => {
  const h = await seedCorpus();
  let touched = false;
  const repository = {
    searchBySpace: async () => {
      touched = true;
      return [];
    },
  };
  const configRepository = new InMemoryConfigRepository({ excluded_spaces: JSON.stringify(['Solenym']) });

  const result = await searchFindings({
    spaceKey: 'solenym',
    annotationRepository: repository,
    configRepository,
    canReadDocument: async () => {
      touched = true;
      return true;
    },
  });

  assert.deepEqual(result, { spaceKey: 'solenym', excluded: true, count: 0, findings: [] });
  assert.equal(touched, false, 'excluded spaces must not reach the query or authorization');
});

test('the memory search fake refuses to search without its document repository', async () => {
  const repository = new InMemoryAnnotationRepository();
  await assert.rejects(() => repository.searchBySpace('solenym'), /documentRepository/);
});

test('a search hit carries the page sensitivity, so a chip needs no second read', async () => {
  const h = await harness({
    documents: [doc({ labels: ['confidential'] }), doc({ documentId: 'doc2', labels: [] })],
    annotations: [
      finding(),
      finding({ id: 'a2', documentId: 'doc2', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const result = await searchFindings({
    spaceKey: 'solenym',
    annotationRepository: h.annotationRepository,
    configRepository: h.configRepository,
    canReadDocument: ALLOW,
  });

  const labelled = result.findings.find((entry) => entry.id === 'a1');
  const plain = result.findings.find((entry) => entry.id === 'a2');

  assert.deepEqual(labelled.sensitivity, { level: 'confidential', label: 'confidential' });
  assert.equal(plain.sensitivity, null);
});

test('a hidden page cannot fill the candidate cap and hide a readable finding behind it', async () => {
  const hidden = Array.from({ length: 50 }, (_, index) =>
    finding({
      id: `hidden-${String(index).padStart(2, '0')}`,
      documentId: 'hidden-doc',
      priority: 'critical',
      quoteHash: `${index}`.padStart(64, '0'),
    }),
  );
  const readable = finding({
    id: 'readable',
    documentId: 'readable-doc',
    priority: 'low',
    quoteHash: 'r'.padEnd(64, '0'),
  });
  const h = await harness({
    documents: [doc({ documentId: 'hidden-doc' }), doc({ documentId: 'readable-doc', title: 'Readable' })],
    annotations: [...hidden, readable],
  });

  const result = await searchFindings({
    spaceKey: 'solenym',
    limit: 1,
    annotationRepository: h.annotationRepository,
    configRepository: h.configRepository,
    canReadDocument: async (documentId) => documentId === 'readable-doc',
  });

  assert.equal(result.count, 1);
  assert.equal(result.findings[0].id, 'readable', 'the search paged past the 50 hidden candidates');
});

test('a status filter for Needs review also finds legacy inferred findings', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [
      finding({ id: 'legacy', status: 'inferred', quoteHash: 'h1'.padEnd(64, '0') }),
      finding({ id: 'current', status: 'needs_verification', quoteHash: 'h2'.padEnd(64, '0') }),
    ],
  });

  const result = await searchFindings({
    spaceKey: 'solenym',
    status: 'needs_verification',
    annotationRepository: h.annotationRepository,
    configRepository: h.configRepository,
    canReadDocument: ALLOW,
  });

  assert.deepEqual(result.findings.map((entry) => entry.id).sort(), ['current', 'legacy']);
});

test('a linked Jira task travels with the finding and no other rows are linked', async () => {
  const h = await harness({
    documents: [doc()],
    annotations: [finding(), finding({ id: 'a2', category: 'decision', priority: 'low', quoteHash: 'h2'.padEnd(64, '0') })],
  });
  await h.annotationRepository.recordLink({
    id: 'link-1',
    annotationId: 'a1',
    relation: 'tracked_by',
    targetType: 'jira_issue',
    targetId: 'ENG-42',
    actorAccountId: 'acc-1',
    at: NOW,
  });

  const result = await searchFindings({
    spaceKey: 'solenym',
    annotationRepository: h.annotationRepository,
    configRepository: h.configRepository,
    canReadDocument: ALLOW,
  });

  const linked = result.findings.find((entry) => entry.id === 'a1');
  const plain = result.findings.find((entry) => entry.id === 'a2');
  assert.deepEqual(linked.linkedIssues, [
    { id: 'link-1', key: 'ENG-42', relation: 'tracked_by', createdAt: NOW.toISOString() },
  ]);
  assert.deepEqual(plain.linkedIssues, []);
});
