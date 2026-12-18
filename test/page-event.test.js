import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePageEvent } from '../src/core/page-event.js';

/** Shaped like the payload in the Forge Confluence events reference. */
function pageEvent(overrides = {}) {
  return {
    body: {
      eventType: 'avi:confluence:updated:page',
      atlassianId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2',
      eventCreatedDate: '2026-12-17T09:30:00.000Z',
      selfGenerated: false,
      content: {
        id: '4063482',
        type: 'page',
        status: 'current',
        title: 'solenym',
        space: { id: 32901, key: 'solenym' },
        version: { number: 4, by: { accountId: '712020:bb22' } },
      },
      ...overrides,
    },
  };
}

test('an updated page reduces to the facts the pipeline needs', () => {
  const parsed = parsePageEvent(pageEvent());

  assert.equal(parsed.ok, true);
  assert.equal(parsed.documentId, '4063482');
  assert.equal(parsed.versionNumber, 4);
  assert.equal(parsed.spaceKey, 'solenym');
  assert.equal(parsed.spaceId, '32901', 'numeric space ids become strings for the documents column');
  assert.equal(parsed.requestedBy, '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2');
  assert.equal(parsed.at.toISOString(), '2026-12-17T09:30:00.000Z');
});

test('a created page is treated the same as an update', () => {
  const parsed = parsePageEvent(pageEvent({ eventType: 'avi:confluence:created:page' }));
  assert.equal(parsed.ok, true);
});

test('drafts, archived and trashed pages never reach a model', () => {
  for (const status of ['draft', 'archived', 'trashed', 'historical']) {
    const parsed = parsePageEvent(pageEvent({ content: { ...pageEvent().body.content, status } }));
    assert.equal(parsed.ok, false);
    assert.equal(parsed.reason, 'not_current');
  }
});

test('a self-generated event is refused even if the manifest filter missed it', () => {
  const parsed = parsePageEvent(pageEvent({ selfGenerated: true }));
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'self_generated');
});

test('blog posts and other content types are out of scope for v1', () => {
  const parsed = parsePageEvent(pageEvent({ eventType: 'avi:confluence:updated:blogpost' }));
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'not_a_page_write');
});

test('a payload without content or version is malformed, not actionable', () => {
  assert.equal(parsePageEvent({ body: { eventType: 'avi:confluence:updated:page' } }).reason, 'malformed');

  const noVersion = pageEvent({ content: { ...pageEvent().body.content, version: undefined } });
  assert.equal(parsePageEvent(noVersion).reason, 'malformed');
});

test('an event with no usable timestamp is refused, because the instant must not be invented', () => {
  assert.equal(parsePageEvent(pageEvent({ eventCreatedDate: undefined })).reason, 'no_timestamp');
  assert.equal(parsePageEvent(pageEvent({ eventCreatedDate: 'not a date' })).reason, 'no_timestamp');
});
