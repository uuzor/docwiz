import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  ForgeJiraClient,
  browseUrlFromSelf,
  textToAdf,
} from '../src/infrastructure/jira/jira-client.js';

test('plain task text becomes a valid ADF document', () => {
  const adf = textToAdf('First line\n\nThird line');

  assert.equal(adf.type, 'doc');
  assert.equal(adf.version, 1);
  assert.deepEqual(adf.content, [
    { type: 'paragraph', content: [{ type: 'text', text: 'First line' }] },
    { type: 'paragraph' },
    { type: 'paragraph', content: [{ type: 'text', text: 'Third line' }] },
  ]);
});

test('the Jira client sends the v3 create-issue shape and derives the browse URL', async () => {
  const requests = [];
  const client = new ForgeJiraClient({
    request: async (payload) => {
      requests.push(payload);
      return {
        id: '10042',
        key: 'ENG-42',
        self: 'https://one-atlas-magy.atlassian.net/rest/api/3/issue/10042',
      };
    },
  });

  const created = await client.createIssue({
    projectKey: 'ENG',
    issueType: 'Task',
    summary: 'Docwiz High Risk: Launch plan',
    description: 'Finding: "The launch is blocked"\nPage link: https://example.test/page',
  });

  assert.deepEqual(created, {
    key: 'ENG-42',
    id: '10042',
    url: 'https://one-atlas-magy.atlassian.net/browse/ENG-42',
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].fields.project, { key: 'ENG' });
  assert.deepEqual(requests[0].fields.issuetype, { name: 'Task' });
  assert.equal(requests[0].fields.summary, 'Docwiz High Risk: Launch plan');
  assert.equal(requests[0].fields.description.type, 'doc');
  assert.equal(requests[0].fields.description.content[0].content[0].text, 'Finding: "The launch is blocked"');
});

test('a summary longer than Jira accepts is capped instead of failing the request', async () => {
  let sent = null;
  const client = new ForgeJiraClient({
    request: async (payload) => {
      sent = payload;
      return { key: 'ENG-1', id: '1', self: null };
    },
  });

  await client.createIssue({
    projectKey: 'ENG',
    issueType: 'Task',
    summary: 'x'.repeat(400),
    description: 'body',
  });

  assert.equal(sent.fields.summary.length, 255);
});

test('a response with no key is a failed handoff, not a phantom link', async () => {
  const client = new ForgeJiraClient({ request: async () => ({ id: '10042' }) });

  await assert.rejects(
    () => client.createIssue({ projectKey: 'ENG', issueType: 'Task', summary: 'x', description: 'y' }),
    (error) => error.code === 'JIRA_REQUEST_FAILED',
  );
});

test('a Jira remote link attaches the Confluence page without failing the handoff', async () => {
  const calls = [];
  const client = new ForgeJiraClient({
    request: async () => ({ key: 'ENG-42', id: '1', self: null }),
    linkRequest: async (issueKey, payload) => calls.push({ issueKey, payload }),
  });

  assert.equal(
    await client.linkIssueToPage({
      issueKey: 'ENG-42',
      url: 'https://site.atlassian.net/wiki/spaces/solenym/pages/doc-1',
      title: 'Launch plan',
    }),
    true,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].issueKey, 'ENG-42');
  assert.equal(calls[0].payload.object.url, 'https://site.atlassian.net/wiki/spaces/solenym/pages/doc-1');
  assert.equal(calls[0].payload.object.title, 'Launch plan');
  assert.equal(await client.linkIssueToPage({ issueKey: 'ENG-42', url: null }), false);
});

test('a missing browse URL stays null instead of being guessed', () => {
  assert.equal(browseUrlFromSelf('not a url', 'ENG-1'), null);
  assert.equal(browseUrlFromSelf(null, 'ENG-1'), null);
});

test('Jira handoff transport always calls asUser, never asApp', async () => {
  const source = await readFile(new URL('../src/infrastructure/jira/jira-client.js', import.meta.url), 'utf8');

  assert.match(source, /api\.asUser\(\)\.requestJira/);
  assert.doesNotMatch(source, /api\.asApp\s*\(/);
});
