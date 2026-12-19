import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyzeDocument } from '../src/core/use-cases/analyze-document.js';
import { LlmError } from '../src/ports/llm-port.js';
import { DocumentSource } from '../src/ports/content-port.js';
import { FixtureSource } from '../src/infrastructure/confluence/fixture-source.js';
import { CORPUS_DIR } from './fixtures/index.js';
import { fakeLlm } from './support/fake-llm.js';
import {
  InMemoryAnnotationRepository,
  InMemoryConfigRepository,
  InMemoryCorpusRepository,
  InMemoryDocumentRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-17T09:00:00.000Z');
const AUTHOR = { accountId: '712020:bb22', displayName: 'Marcus Lee' };

/** A source whose version and text the test controls, so re-analysis can be exercised. */
class ScriptedSource extends DocumentSource {
  constructor({ version = 3, text }) {
    super();
    this.version = version;
    this.text = text;
  }

  async fetchDocument(documentId) {
    return {
      ref: {
        documentId,
        sourceKind: 'page',
        spaceKey: 'solenym',
        spaceId: '32901',
        title: 'Campaign brief',
        version: this.version,
        updatedAt: NOW.toISOString(),
      },
      bodyStorage: this.text,
      author: AUTHOR,
      authorSource: 'version_history',
      labels: [],
    };
  }

  extractText(snapshot) {
    return snapshot.bodyStorage;
  }
}

function harness({ source, llm }) {
  const annotationRepository = new InMemoryAnnotationRepository();
  const documentRepository = new InMemoryDocumentRepository();
  return {
    annotationRepository,
    documentRepository,
    run: (overrides = {}) =>
      analyzeDocument({
        documentId: '8200002',
        source,
        documentRepository,
        annotationRepository,
        llm,
        now: NOW,
        ...overrides,
      }),
  };
}

test('persists the document and the annotations the model proposed', async () => {
  const source = new FixtureSource(CORPUS_DIR);
  const llm = fakeLlm([
    [
      { quote: 'Total campaign budget is $120,000', category: 'financial', priority: 'high', confidence: 0.95 },
      { quote: 'Creative assets are due 12 January 2027', category: 'deadline', priority: 'medium', confidence: 0.9 },
    ],
  ]);
  const { run, annotationRepository, documentRepository } = harness({ source, llm });

  const result = await run();

  assert.equal(result.kept, 2);
  assert.equal(result.inserted, 2);
  assert.equal(result.updated, 0);
  assert.equal(result.retired, 0);

  const document = await documentRepository.findById('8200002');
  assert.equal(document.analyzedVersion, 3);
  assert.equal(document.indexState, 'pending', 'analysis does not claim to have indexed the page');
  assert.equal(document.spaceId, '32901');
  assert.match(document.contentHash, /^[0-9a-f]{64}$/);

  const stored = await annotationRepository.listByDocument('8200002');
  assert.equal(stored.length, 2);
  for (const annotation of stored) {
    assert.equal(annotation.authorAccountId, AUTHOR.accountId, 'authorship comes from metadata');
    assert.equal(annotation.authorSource, 'version_history');
    assert.equal(annotation.versionNumber, 3);
    assert.ok(annotation.spanStart >= 0);
    assert.ok(annotation.spanEnd > annotation.spanStart);
  }
});

test('a quote that is not in the document is refused, and no annotation is written', async () => {
  const source = new FixtureSource(CORPUS_DIR);
  const llm = fakeLlm([
    [{ quote: 'We will double the campaign budget in Q4', category: 'financial', priority: 'high', confidence: 0.99 }],
  ]);
  const { run, annotationRepository, documentRepository } = harness({ source, llm });

  const result = await run();

  assert.equal(result.kept, 0);
  assert.equal(result.inserted, 0);
  assert.deepEqual(result.dropped.map((entry) => entry.reason), ['quote_not_found']);
  assert.equal((await annotationRepository.listByDocument('8200002')).length, 0);

  // The document is still recorded as analyzed: otherwise a page with nothing to flag would be
  // re-analyzed forever, and every run would pay for the same empty answer.
  const document = await documentRepository.findById('8200002');
  assert.equal(document.analyzedVersion, 3);
});

test('an author named by the model never reaches the record', async () => {
  const source = new FixtureSource(CORPUS_DIR);
  const llm = fakeLlm([
    [
      {
        quote: 'Total campaign budget is $120,000',
        category: 'financial',
        priority: 'high',
        confidence: 0.95,
        author: 'Jane Doe',
        authorAccountId: 'invented',
      },
    ],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  const [annotation] = await annotationRepository.listByDocument('8200002');

  assert.equal(annotation.authorAccountId, AUTHOR.accountId);
  assert.equal(JSON.stringify(annotation).includes('Jane Doe'), false);
});

test('re-analysis supersedes what survived and retires what vanished', async () => {
  const source = new ScriptedSource({
    version: 3,
    text: 'The campaign budget is $120,000 and must be approved by finance. The launch is blocked on pricing.',
  });
  const llm = fakeLlm([
    [
      { quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 },
      { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.9 },
    ],
    [{ quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 }],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  const first = await annotationRepository.listByDocument('8200002');
  assert.equal(first.length, 2);
  const budgetBefore = first.find((annotation) => annotation.category === 'financial');
  const riskBefore = first.find((annotation) => annotation.category === 'risk');

  source.version = 4;
  source.text = 'The campaign budget is $120,000 and must be approved by finance.';

  const result = await run({ now: new Date('2026-12-18T09:00:00.000Z') });

  assert.equal(result.kept, 1);
  assert.equal(result.superseded, 1);
  assert.equal(result.retired, 1);

  const budgetAfter = await annotationRepository.findById(budgetBefore.id);
  assert.equal(budgetAfter.status, 'superseded');
  assert.ok(budgetAfter.supersededBy, 'a surviving finding points at its replacement');

  const riskAfter = await annotationRepository.findById(riskBefore.id);
  assert.equal(riskAfter.status, 'superseded');
  assert.equal(riskAfter.supersededBy, null, 'a vanished finding has no successor');

  const events = await annotationRepository.listEvents(riskBefore.id);
  assert.equal(events.at(-1).payload.reason, 'no_longer_present');
});

test('a verified finding is carried into the new version as needing re-verification', async () => {
  const source = new ScriptedSource({
    version: 3,
    text: 'The launch is blocked on pricing. The budget is $120,000.',
  });
  const llm = fakeLlm([
    [
      { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.9 },
      { quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 },
    ],
    [{ quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 }],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  const [risk] = (await annotationRepository.listByDocument('8200002')).filter(
    (annotation) => annotation.category === 'risk',
  );
  await annotationRepository.recordVerdict(risk.id, { status: 'verified', actorAccountId: '712020:user', at: NOW });

  source.version = 4;
  source.text = 'The budget is $120,000.';

  const result = await run({ now: new Date('2026-12-18T09:00:00.000Z') });

  assert.equal(result.retired, 0, 'a verified annotation is not retired as machine drift');
  assert.equal(result.reverified, 1);
  const old = await annotationRepository.findById(risk.id);
  assert.equal(old.status, 'superseded');
  assert.ok(old.supersededBy, 'the old decision points to its carried replacement');
  const carried = await annotationRepository.findById(old.supersededBy);
  assert.equal(carried.status, 'needs_reverification');
  assert.equal(carried.versionNumber, 4);
  assert.equal(carried.quoteExcerpt, risk.quoteExcerpt);
  const events = await annotationRepository.listEvents(old.id);
  assert.equal(events.at(-1).payload.reason, 'reverify_after_edit');
  assert.equal(events.some((event) => event.eventType === 'verified' && event.actorAccountId === '712020:user'), true);
});

test('a verified finding still flagged by the model is carried as needs_reverification', async () => {
  const source = new ScriptedSource({
    version: 3,
    text: 'The launch is blocked on pricing. The budget is $120,000.',
  });
  const llm = fakeLlm([
    [
      { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.9 },
      { quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 },
    ],
    [
      { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.9 },
      { quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 },
    ],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  const [risk] = (await annotationRepository.listByDocument('8200002')).filter(
    (annotation) => annotation.category === 'risk',
  );
  await annotationRepository.recordVerdict(risk.id, { status: 'verified', actorAccountId: 'u1', at: NOW });

  source.version = 4;
  const result = await run({ now: new Date('2026-12-18T09:00:00.000Z') });

  assert.equal(result.reverified, 1);
  const rows = await annotationRepository.listByDocument('8200002');
  const old = await annotationRepository.findById(risk.id);
  assert.equal(old.status, 'superseded');
  const carried = await annotationRepository.findById(old.supersededBy);
  assert.equal(carried.status, 'needs_reverification');
  assert.equal(carried.versionNumber, 4);
  assert.equal(rows.filter((row) => row.versionNumber === 4 && row.category === 'risk').length, 1);
});

test('the use case refuses to run without an explicit instant', async () => {
  const { run } = harness({
    source: new FixtureSource(CORPUS_DIR),
    llm: fakeLlm([]),
  });

  await assert.rejects(() => run({ now: undefined }), /explicit Date/);
});

test('a model failure writes nothing at all', async () => {
  const source = new FixtureSource(CORPUS_DIR);
  const llm = fakeLlm([new LlmError('upstream timed out', { code: 'timeout' })]);
  const { run, annotationRepository, documentRepository } = harness({ source, llm });

  await assert.rejects(() => run(), /upstream timed out/);

  assert.equal((await annotationRepository.listByDocument('8200002')).length, 0);
  assert.equal(await documentRepository.findById('8200002'), null);
});

test('analyzing an older version does not move the document backwards', async () => {
  const source = new ScriptedSource({ version: 3, text: 'The budget is $120,000.' });
  const llm = fakeLlm([[{ quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 }]]);
  const { run, documentRepository, annotationRepository } = harness({ source, llm });

  await documentRepository.upsert({
    documentId: '8200002',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '32901',
    title: 'Campaign brief',
    currentVersion: 9,
    analyzedVersion: 9,
    indexState: 'indexed',
    updatedAt: NOW,
  });

  await run();

  const document = await documentRepository.findById('8200002');
  assert.equal(document.currentVersion, 9, 'the page is still ahead of what was analyzed');
  assert.equal(
    document.analyzedVersion,
    9,
    'a late run for an older version must not hide the fresher findings already on the page',
  );

  const stored = await annotationRepository.listByDocument('8200002');
  assert.equal(
    stored.every((annotation) => annotation.versionNumber === 3),
    true,
    'the findings are still recorded against the version that was actually read',
  );
});


test('calibration runs inside the use case, so noise never reaches the store', async () => {
  const source = new ScriptedSource({
    version: 3,
    text: 'The campaign budget is $120,000. Creative assets are due 12 January 2027. The launch is blocked on pricing.',
  });
  const llm = fakeLlm([
    [
      { quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 },
      { quote: 'Creative assets are due 12 January 2027', category: 'deadline', priority: 'high', confidence: 0.9 },
      { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.2 },
    ],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  const result = await run();

  assert.equal(result.kept, 2, 'the low-confidence finding is not published');
  assert.equal(result.suppressed.lowConfidence, 1);
  assert.equal((await annotationRepository.listByDocument('8200002')).length, 2);
});

test('a lower confidence floor publishes low-confidence text but keeps it in human review', async () => {
  // Calibration controls publication, not the trust model: every model finding still starts as
  // needs_verification, so lowering the floor never silently turns a finding into a verdict.
  const source = new ScriptedSource({ text: 'The launch is blocked on pricing.' });
  const llm = fakeLlm([[{ quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.6 }]]);
  const { run, annotationRepository } = harness({ source, llm });

  const result = await run({
    configRepository: new InMemoryConfigRepository({ 'analysis.confidence_floor': '0.5' }),
  });

  assert.equal(result.kept, 1);
  const [stored] = await annotationRepository.listByDocument('8200002');
  assert.equal(stored.status, 'needs_verification');
});

test('a finding the policy suppresses is retired for the right reason', async () => {
  const source = new ScriptedSource({
    version: 3,
    text: 'The launch is blocked on pricing. The budget is $120,000.',
  });
  const candidates = [
    { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'critical', confidence: 0.9 },
    { quote: '$120,000', category: 'financial', priority: 'high', confidence: 0.9 },
  ];
  const llm = fakeLlm([candidates, candidates]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  const budgetBefore = (await annotationRepository.listByDocument('8200002')).find(
    (annotation) => annotation.category === 'financial',
  );

  // Same text, same candidates, but the cap now admits a single finding: the critical risk
  // outranks the financial one, so the budget is retired even though its sentence is unchanged.
  source.version = 4;
  const result = await run({ now: new Date('2026-12-18T09:00:00.000Z'), maxFindings: 1 });

  assert.equal(result.kept, 1);
  assert.equal(result.suppressed.overCap, 1);

  const retired = await annotationRepository.findById(budgetBefore.id);
  assert.equal(retired.status, 'superseded');
  assert.equal(retired.supersededBy, null, 'it was dropped by policy, not replaced');
  const events = await annotationRepository.listEvents(budgetBefore.id);
  assert.equal(
    events.at(-1).payload.reason,
    'suppressed_by_calibration',
    'the audit trail must not claim the text disappeared when policy dropped it',
  );
});

test('analysis refreshes the corpus from the body it already fetched', async () => {
  const source = new ScriptedSource({
    text: 'Decision\nThe vendor SLA credits are unclear.\n\nBudget is $60,000.',
  });
  const corpusRepository = new InMemoryCorpusRepository();
  const { run } = harness({ source, llm: fakeLlm([[]]) });

  const result = await run({ corpusRepository });

  const blocks = await corpusRepository.listBlocks('8200002', result.version);
  assert.deepEqual(blocks.map((block) => block.text), [
    'Decision',
    'The vendor SLA credits are unclear.',
    'Budget is $60,000.',
  ]);
  assert.deepEqual(blocks[2].entities.map((entity) => entity.kind), ['money']);
});

test('the corpus is refreshed before the model is called, so a quota refusal still leaves blocks', async () => {
  const source = new ScriptedSource({ text: 'Decision\nThe vendor SLA credits are unclear.' });
  const corpusRepository = new InMemoryCorpusRepository();
  const llm = {
    async complete() {
      throw new LlmError('quota exceeded', { code: 'quota_exceeded' });
    },
  };
  const { run, documentRepository } = harness({ source, llm });

  await assert.rejects(() => run({ corpusRepository }));

  assert.equal((await corpusRepository.listBlocks('8200002', 3)).length, 2, 'indexing does not depend on credits');
  assert.equal((await documentRepository.findById('8200002')).indexState, 'indexed');
});

test('drift tells a removed sentence apart from a sentence the model stopped flagging', async () => {
  const source = new ScriptedSource({
    version: 3,
    text: 'The launch is blocked on pricing. The budget is $120,000.',
  });
  const llm = fakeLlm([
    [
      { quote: 'The launch is blocked on pricing.', category: 'risk', priority: 'high', confidence: 0.9 },
      { quote: 'The budget is $120,000.', category: 'financial', priority: 'high', confidence: 0.9 },
    ],
    // v4 keeps the budget sentence verbatim, rewrites the pricing one, and adds a decision.
    [
      { quote: 'The budget is $120,000.', category: 'financial', priority: 'high', confidence: 0.9 },
      { quote: 'The launch moves to January.', category: 'decision', priority: 'medium', confidence: 0.9 },
    ],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  source.version = 4;
  source.text = 'The launch moves to January. The budget is $120,000.';

  const result = await run({ now: new Date('2026-12-18T09:00:00.000Z') });

  assert.deepEqual(result.drift, { added: 1, carried: 1, removed: 1, unflagged: 0 });

  const rows = await annotationRepository.listByDocument('8200002');
  const budget = rows.find((row) => row.versionNumber === 4 && row.category === 'financial');
  const decision = rows.find((row) => row.versionNumber === 4 && row.category === 'decision');
  const pricing = rows.find((row) => row.category === 'risk');

  assert.equal(budget.changeKind, 'carried');
  assert.equal(decision.changeKind, 'added');
  assert.equal(pricing.changeKind, 'removed');
  assert.equal(pricing.changedAtVersion, 4);
  assert.equal(pricing.status, 'superseded');
});

test('a re-run at the same version claims nothing, because nothing was compared', async () => {
  const source = new ScriptedSource({ version: 3, text: 'The budget is $120,000.' });
  const llm = fakeLlm([
    [{ quote: 'The budget is $120,000.', category: 'financial', priority: 'high', confidence: 0.9 }],
    [{ quote: 'The budget is $120,000.', category: 'financial', priority: 'high', confidence: 0.9 }],
  ]);
  const { run, annotationRepository } = harness({ source, llm });

  await run();
  const result = await run({ now: new Date('2026-12-18T09:00:00.000Z') });

  assert.deepEqual(result.drift, { added: 0, carried: 0, removed: 0, unflagged: 0 });

  const [row] = await annotationRepository.listByDocument('8200002');
  assert.equal(row.changeKind, null, 'a same-version re-run must not look like drift');
});
