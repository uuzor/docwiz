import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readFullQuote } from '../src/core/use-cases/read-full-quote.js';
import { InMemoryAnnotationRepository } from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T09:00:00.000Z');
const TEXT = 'The launch is blocked by legal review. The team agreed to slip the date by two weeks.';

function annotation(overrides) {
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
    spanEnd: 41,
    quoteHash: 'h1'.padEnd(64, '0'),
    // The stored excerpt is deliberately shorter than the span, so a test that passes here
    // cannot be passing by echoing the excerpt back.
    quoteExcerpt: 'The launch is blocked',
    authorAccountId: 'author-1',
    authorSource: 'version_history',
    createdAt: NOW,
    supersededBy: null,
    ...overrides,
  };
}

function source({ text = TEXT, version = 2, fail = false } = {}) {
  const calls = { fetch: 0 };
  return {
    calls,
    async fetchDocument() {
      calls.fetch += 1;
      if (fail) throw new Error('Confluence said no');
      return { ref: { version } };
    },
    extractText() {
      return text;
    },
  };
}

async function harness({ annotations = [annotation()] } = {}) {
  const annotationRepository = new InMemoryAnnotationRepository();
  for (const entry of annotations) await annotationRepository.upsertAnalysis(entry);
  return { annotationRepository };
}

const deps = (h, overrides = {}) => ({
  annotationId: 'a1',
  documentId: 'doc1',
  annotationRepository: h.annotationRepository,
  source: source(),
  canReadDocument: async () => true,
  ...overrides,
});

test('the full span is returned, not the truncated excerpt', async () => {
  const h = await harness();

  const result = await readFullQuote(deps(h));

  assert.equal(result.ok, true);
  assert.equal(result.quote, TEXT.slice(0, 41));
  assert.equal(result.quote, TEXT.slice(0, 41));
  assert.equal(result.quote, 'The launch is blocked by legal review. Th');
  assert.notEqual(result.quote, annotation().quoteExcerpt);
  assert.equal(result.spanFound, true);
  assert.equal(result.pageChanged, false);
  assert.equal(result.analyzedVersion, 2);
});

test('a page edited since analysis is flagged, because the offsets may no longer describe it', async () => {
  const h = await harness();

  const result = await readFullQuote(deps(h, { source: source({ version: 5 }) }));

  assert.equal(result.ok, true);
  assert.equal(result.pageChanged, true);
  assert.equal(result.pageVersion, 5);
});

test('a reader without access gets no page text and no API call', async () => {
  const h = await harness();
  const fake = source();

  const result = await readFullQuote(
    deps(h, { canReadDocument: async () => false, source: fake }),
  );

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not_authorized');
  assert.equal(result.quote, undefined);
  assert.equal(fake.calls.fetch, 0);
});

test('a finding that is not on this page is refused rather than read from another', async () => {
  const h = await harness({ annotations: [annotation({ id: 'other', documentId: 'doc1' })] });

  const result = await readFullQuote(deps(h));

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not_found');
});

test('a Confluence failure is reported as unavailable, not thrown at the macro', async () => {
  const h = await harness();

  const result = await readFullQuote(deps(h, { source: source({ fail: true }) }));

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'page_unavailable');
});

test('offsets past the end of the text fall back to the excerpt and say so', async () => {
  const h = await harness({ annotations: [annotation({ spanStart: 900, spanEnd: 940 })] });

  const result = await readFullQuote(deps(h));

  assert.equal(result.ok, true);
  assert.equal(result.spanFound, false);
  assert.equal(result.quote, 'The launch is blocked');
});

test('a very long span is capped instead of shipping a whole section to the browser', async () => {
  const h = await harness();

  const result = await readFullQuote(deps(h, { maxLength: 12 }));

  assert.equal(result.quote, TEXT.slice(0, 12));
  assert.equal(result.truncated, true);
});

test('missing ids and a missing permission check are refused up front', async () => {
  const h = await harness();

  assert.deepEqual(await readFullQuote(deps(h, { documentId: null })), { ok: false, reason: 'missing_document_id' });
  assert.deepEqual(await readFullQuote(deps(h, { annotationId: null })), { ok: false, reason: 'missing_annotation_id' });

  await assert.rejects(() => readFullQuote(deps(h, { canReadDocument: undefined })), { name: 'TypeError' });
});
