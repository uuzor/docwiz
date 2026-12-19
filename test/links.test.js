import assert from 'node:assert/strict';
import { test } from 'node:test';

import { documentLinkId } from '../src/core/ids.js';
import { extractPageLinks } from '../src/core/links.js';

test('a page link carrying an id is a resolved reference', () => {
  const links = extractPageLinks('<p>See <ri:page ri:content-title="ADR-014" ri:content-id="8200005" /></p>');

  assert.deepEqual(links, [
    { targetTitle: 'ADR-014', targetDocumentId: '8200005', relation: 'references', resolved: true },
  ]);
});

test('a link with only a title is unresolved, not dropped', () => {
  const links = extractPageLinks('<ac:link><ri:page ri:content-title="Q3 Campaign Brief" /></ac:link>');

  assert.deepEqual(links, [
    { targetTitle: 'Q3 Campaign Brief', targetDocumentId: null, relation: 'references', resolved: false },
  ]);
});

test('the same target linked twice is one reference, and the id wins', () => {
  const links = extractPageLinks(
    '<ri:page ri:content-title="ADR-014" /><p><ri:page ri:content-title="ADR-014" ri:content-id="8200005" /></p>',
  );

  assert.equal(links.length, 1);
  assert.equal(links[0].targetDocumentId, '8200005');
  assert.equal(links[0].resolved, true);
});

test('an escaped title is decoded, because the storage format escapes it', () => {
  const links = extractPageLinks('<ri:page ri:content-title="Q&amp;A policy" />');

  assert.equal(links[0].targetTitle, 'Q&A policy');
});

test('a page with no links and a non-string body yield nothing', () => {
  assert.deepEqual(extractPageLinks('<p>No links here.</p>'), []);
  assert.deepEqual(extractPageLinks(null), []);
});

test('the link id is stable for the same target and different for another', () => {
  const base = { documentId: '8200001', versionNumber: 3 };

  assert.equal(
    documentLinkId({ ...base, targetDocumentId: '8200005' }),
    documentLinkId({ ...base, targetDocumentId: '8200005' }),
    'a retried index must rewrite the same row',
  );
  assert.notEqual(documentLinkId({ ...base, targetDocumentId: '8200005' }), documentLinkId({ ...base, targetDocumentId: '8200004' }));
  assert.equal(
    documentLinkId({ ...base, targetTitle: 'Q3 Campaign Brief' }),
    documentLinkId({ ...base, targetTitle: 'q3 campaign brief' }),
    'a title reference is case-insensitive',
  );
});
