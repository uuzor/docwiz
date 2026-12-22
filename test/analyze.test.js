import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { buildAnnotations, MAX_NEXT_STEP, MAX_REASON } from '../src/core/analyze.js';
import { parseCandidates } from '../src/core/extract.js';
import { annotationId } from '../src/core/ids.js';
import { scorePriority } from '../src/core/priority.js';
import {
  buildAnalysisPrompt,
  DEFAULT_PROMPT_VERSION,
  PROMPT_V1,
  PROMPT_V2,
  PROMPT_V3,
  PROMPT_V4,
} from '../src/core/prompt.js';
import { hashQuote } from '../src/core/quote.js';
import { locateQuote, segmentText } from '../src/core/spans.js';
import { MAX_QUOTE_EXCERPT } from '../src/core/taxonomy.js';

const TEXT = await readFile(new URL('./fixtures/external/adr-readme.md', import.meta.url), 'utf8');
const SEGMENTS = segmentText(TEXT);

const REAL_QUOTES = [
  'captures an important architecture decision made along with its context and consequences',
  'File name conventions for ADRs',
  'How to start using ADRs with git',
];

const author = { accountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2', displayName: 'Vic Ezealor' };
const createdAt = new Date('2026-12-17T08:00:00.000Z');

function candidateFor(quote, overrides = {}) {
  const segment = SEGMENTS.find((entry) => entry.text.includes(quote));
  return {
    segmentId: segment?.id ?? null,
    quote,
    category: 'decision',
    priority: 'medium',
    confidence: 0.9,
    ...overrides,
  };
}

function analyze(candidates, overrides = {}) {
  return buildAnnotations({
    documentId: 'ext-adr-readme',
    versionNumber: 1,
    text: TEXT,
    segments: SEGMENTS,
    candidates,
    author,
    authorSource: 'version_history',
    createdAt,
    ...overrides,
  });
}

test('every segment keeps exact offsets into the real document', () => {
  assert.ok(SEGMENTS.length > 5, 'the document should segment into many blocks');
  for (const segment of SEGMENTS) {
    assert.equal(TEXT.slice(segment.start, segment.end), segment.text, `${segment.id} drifted`);
  }
  assert.equal(SEGMENTS[0].start, 0);
  assert.equal(SEGMENTS.at(-1).end, TEXT.trimEnd().length, 'the tail must not be dropped');
});

test('long paragraphs are split without losing a character', () => {
  const text = `${'alpha '.repeat(400)}\n\nshort tail`;
  const segments = segmentText(text, { maxChars: 500 });

  for (const segment of segments) {
    assert.equal(text.slice(segment.start, segment.end), segment.text);
    assert.ok(segment.text.length <= 500);
  }
  assert.equal(segments.at(-1).end, text.length);
});

test('quotes are found despite whitespace and case, and invented quotes are not', () => {
  assert.deepEqual(locateQuote(TEXT, REAL_QUOTES[0]).start >= 0, true);
  assert.equal(locateQuote(TEXT, 'CAPTURES   an important architecture decision').start >= 0, true);
  assert.equal(locateQuote(TEXT, 'the vendor shall indemnify the customer for all liabilities'), null);
});

test('typographic apostrophes and a drifted tail still anchor to the real sentence', () => {
  const straight = "Don't alter existing information in an ADR. Instead, amend the ADR by adding new information, or supersede the ADR by creating a new ADR.";
  const curly = straight.replace("Don't", 'Don\u2019t');
  const drifted = straight.replace('or supersede the ADR by creating a new ADR.', 'or replace it entirely.');

  const exact = locateQuote(TEXT, straight);
  assert.equal(TEXT.slice(exact.start, exact.end), straight, 'the real sentence must be found');

  const fromCurly = locateQuote(TEXT, curly);
  assert.deepEqual(fromCurly, exact, 'a curly apostrophe is the same sentence');

  const fromDrift = locateQuote(TEXT, drifted);
  assert.equal(fromDrift.start, exact.start, 'a drifted tail still anchors to the start');
  assert.ok(fromDrift.end < exact.end, 'the excerpt stops where the model text stopped matching');
  assert.equal(TEXT.slice(fromDrift.start, fromDrift.end).endsWith('or'), false, 'no dangling conjunction');
  assert.ok(straight.startsWith(TEXT.slice(fromDrift.start, fromDrift.end)));
});

test('model output is parsed from bare JSON, fenced JSON and wrapped objects', () => {
  const items = [{ quote: 'a', category: 'risk', priority: 'high', confidence: 0.5 }];

  const withProse = parseCandidates(
    JSON.stringify([
      {
        segmentId: 's1',
        quote: 'we may be subject to penalties',
        category: 'risk',
        priority: 'high',
        confidence: 0.8,
        reason: 'A regulator could impose penalties on this entity.',
        nextStep: 'Confirm the exposure with legal.',
      },
    ]),
  ).candidates[0];
  assert.equal(withProse.reason, 'A regulator could impose penalties on this entity.');
  assert.equal(withProse.nextStep, 'Confirm the exposure with legal.');
  assert.equal(parseCandidates(JSON.stringify(items)).candidates.length, 1);
  assert.equal(parseCandidates(`\`\`\`json\n${JSON.stringify(items)}\n\`\`\``).candidates.length, 1);
  assert.equal(parseCandidates(JSON.stringify({ annotations: items })).candidates.length, 1);

  const mixed = parseCandidates(JSON.stringify([...items, { category: 'risk' }, 'nonsense']));
  assert.equal(mixed.candidates.length, 1);
  assert.equal(mixed.dropped.length, 2);

  assert.throws(() => parseCandidates('I could not analyse this document.'), (error) => error.code === 'invalid_response');
});

test('priority is ranked by our rules, with the model as one input', () => {
  assert.equal(scorePriority({ category: 'risk', modelPriority: 'critical', quote: 'liability cap' }).priority, 'critical');
  assert.equal(scorePriority({ category: 'decision', modelPriority: 'medium', quote: 'we chose Postgres' }).priority, 'medium');
  assert.equal(scorePriority({ category: 'action', modelPriority: 'low', quote: 'someone should tidy this' }).priority, 'low');
  assert.equal(scorePriority({ category: 'financial', modelPriority: 'low', quote: 'the total is $84,000' }).priority, 'high');
});

test('the prompt names the vocabulary and forbids invented authorship', () => {
  const messages = buildAnalysisPrompt({ segments: SEGMENTS.slice(0, 2), title: 'ADR' });
  const system = messages[0].content;

  assert.equal(messages.length, 2);
  assert.match(system, /verbatim/);
  assert.match(system, /Never state or guess who wrote/);
  assert.match(system, /decision\|requirement\|risk/);
  assert.match(messages[1].content, /\[s1\]/);
});

test('the current prompt asks for completeness and names what does not qualify', () => {
  assert.match(PROMPT_V2, /EVERY qualifying item/);
  assert.match(PROMPT_V2, /zero items or many/);
  assert.match(PROMPT_V2, /Do not include/);
  assert.match(PROMPT_V2, /create a directory/);
  assert.equal(PROMPT_V1.includes('EVERY qualifying item'), false, 'v1 is kept for A/B only');

  assert.throws(() => buildAnalysisPrompt({ segments: [], version: 'v9' }), /unknown prompt version/);
  assert.equal(buildAnalysisPrompt({ segments: [], version: 'v1' })[0].content, PROMPT_V1);
});

test('the default prompt asks for precision and budgets the answer', () => {
  assert.equal(DEFAULT_PROMPT_VERSION, 'v4');

  assert.match(PROMPT_V3, /One item per sentence/);
  assert.match(PROMPT_V3, /zero to five/);
  assert.match(PROMPT_V3, /Quote the commitment itself/);
  assert.match(PROMPT_V3, /Padding the list is not/);
  assert.equal(
    PROMPT_V3.includes('EVERY qualifying item'),
    false,
    'v3 removes the instruction to over-report that v2 carried',
  );
  assert.equal(PROMPT_V3.includes('create a directory'), true, 'the exclusion list survives');
});

test('the default prompt asks why and what next, without letting either invent facts', () => {
  assert.match(PROMPT_V4, /"reason":/);
  assert.match(PROMPT_V4, /"nextStep":/);
  assert.match(PROMPT_V4, /may only restate what the/);
  assert.match(PROMPT_V4, /never add a person, date, number, cause or consequence/);
  assert.match(PROMPT_V4, /Use null when the text implies no action/);
  // The precision work of v3 must survive the addition, or the budget quietly disappears.
  assert.match(PROMPT_V4, /One item per sentence/);
  assert.match(PROMPT_V4, /Padding the list is not/);
  // v1-v3 stay byte-identical for A/B measurement: the new fields live in a separate shape.
  assert.equal(PROMPT_V3.includes('"reason":'), false, 'v3 must not change under measurement');
});

test('real quotes become annotations whose spans select the quoted text', () => {
  const { annotations, dropped } = analyze(REAL_QUOTES.map((quote) => candidateFor(quote)));

  assert.equal(dropped.length, 0);
  assert.equal(annotations.length, 3);

  for (const annotation of annotations) {
    assert.equal(TEXT.slice(annotation.spanStart, annotation.spanEnd), annotation.quoteExcerpt);
    assert.equal(annotation.quoteHash, hashQuote(annotation.quoteExcerpt));
    assert.equal(annotation.authorAccountId, author.accountId);
    assert.equal(annotation.authorSource, 'version_history');
    assert.equal(annotation.status, 'needs_verification', 'model findings start in human review');
    assert.match(annotation.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
});

test('ids are deterministic for the same document, version and quote', () => {
  const [first] = analyze([candidateFor(REAL_QUOTES[0])]).annotations;
  const [again] = analyze([candidateFor(REAL_QUOTES[0])]).annotations;

  assert.equal(first.id, again.id);
  assert.equal(
    first.id,
    annotationId({
      documentId: 'ext-adr-readme',
      versionNumber: 1,
      category: 'decision',
      quoteHash: first.quoteHash,
      spanStart: first.spanStart,
    }),
  );

  const nextVersion = analyze([candidateFor(REAL_QUOTES[0])], { versionNumber: 2 }).annotations[0];
  assert.notEqual(nextVersion.id, first.id, 'a new version must produce new annotations');
});

test('a quote that is not in the document is refused, not stored', () => {
  const { annotations, dropped } = analyze([
    candidateFor(REAL_QUOTES[0]),
    {
      segmentId: 's1',
      quote: 'the vendor shall indemnify the customer for all liabilities',
      category: 'risk',
      priority: 'critical',
      confidence: 0.99,
    },
  ]);

  assert.equal(annotations.length, 1);
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].reason, 'quote_not_found');
});

test('authorship comes from Atlassian metadata, never from the model', () => {
  const candidate = {
    ...candidateFor(REAL_QUOTES[0]),
    author: 'Jane Doe',
    authorAccountId: 'model-invented-account',
    authoredBy: 'Legal Team',
  };

  const [annotation] = analyze([candidate]).annotations;

  assert.equal(annotation.authorAccountId, author.accountId);
  assert.notEqual(annotation.authorAccountId, 'model-invented-account');
  assert.equal(JSON.stringify(annotation).includes('Jane Doe'), false);
});

test('unknown categories are dropped and reported', () => {
  const { annotations, dropped } = analyze([candidateFor(REAL_QUOTES[0], { category: 'vibes' })]);

  assert.equal(annotations.length, 0);
  assert.equal(dropped[0].reason, 'unknown_category');
});

test('duplicate candidates collapse into one annotation', () => {
  const { annotations } = analyze([
    candidateFor(REAL_QUOTES[0], { confidence: 0.75 }),
    candidateFor(REAL_QUOTES[0], { confidence: 0.95 }),
  ]);

  assert.equal(annotations.length, 1);
  assert.equal(annotations[0].confidence, 0.95, 'the most confident reading wins');
});

test('low confidence or unknown author sends an annotation to human verification', () => {
  const [unsure] = analyze([candidateFor(REAL_QUOTES[0], { confidence: 0.4 })]).annotations;
  assert.equal(unsure.status, 'needs_verification');

  const [unattributed] = analyze([candidateFor(REAL_QUOTES[0])], { author: null }).annotations;
  assert.equal(unattributed.status, 'needs_verification');
  assert.equal(unattributed.authorAccountId, null);
});

test('annotations come back in severity order', () => {
  const { annotations } = analyze([
    candidateFor(REAL_QUOTES[0], { category: 'decision', priority: 'low' }),
    candidateFor(REAL_QUOTES[1], { category: 'risk', priority: 'critical' }),
    candidateFor(REAL_QUOTES[2], { category: 'deadline', priority: 'high' }),
  ]);

  assert.deepEqual(
    annotations.map((annotation) => annotation.priority),
    ['critical', 'high', 'low'],
  );
});

test('long quotes are truncated to the column width', () => {
  const long = TEXT.slice(0, 400).replace(/\s+/g, ' ');
  const { annotations } = analyze([
    { segmentId: SEGMENTS[0].id, quote: long, category: 'decision', priority: 'medium', confidence: 0.9 },
  ]);

  assert.equal(annotations[0].quoteExcerpt.length, MAX_QUOTE_EXCERPT);
});

test('the model may explain a finding but not attribute it', () => {
  const [annotation] = analyze([
    candidateFor(REAL_QUOTES[0], {
      reason: 'Sets the record format every later ADR follows.',
      nextStep: 'Confirm the template with the architecture group.',
      // Anything the model says about people is discarded: ownership is resolved deterministically.
      ownerAccountId: '712020:deadbeef',
      owner: 'Someone Else',
    }),
  ]).annotations;

  assert.equal(annotation.reason, 'Sets the record format every later ADR follows.');
  assert.equal(annotation.nextStep, 'Confirm the template with the architecture group.');
  assert.equal(annotation.authorAccountId, author.accountId, 'attribution comes from the author argument');
  assert.equal('owner' in annotation, false, 'the model cannot name an owner');
});

test('model prose is flattened and capped, and an empty string is no reason at all', () => {
  const [annotation] = analyze([
    candidateFor(REAL_QUOTES[0], {
      reason: `  line one\n\nline two ${'x'.repeat(400)}  `,
      nextStep: '   ',
    }),
  ]).annotations;

  assert.equal(annotation.reason.startsWith('line one line two'), true, 'newlines collapse to spaces');
  assert.equal(annotation.reason.length, MAX_REASON);
  assert.equal(annotation.nextStep, null, 'whitespace is not an action');
  assert.ok(MAX_NEXT_STEP > 0);
});

test('a candidate without prose yields nulls rather than empty strings', () => {
  const [annotation] = analyze([candidateFor(REAL_QUOTES[0])]).annotations;

  assert.equal(annotation.reason, null);
  assert.equal(annotation.nextStep, null);
});
