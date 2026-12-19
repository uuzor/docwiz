import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildJiraIssueDraft, createJiraIssue } from '../src/core/use-cases/create-jira-issue.js';
import {
  InMemoryAnnotationRepository,
  InMemoryConfigRepository,
  InMemoryDocumentRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T11:00:00.000Z');

function finding(overrides = {}) {
  return {
    id: 'ann-1',
    documentId: 'doc-1',
    versionNumber: 3,
    category: 'risk',
    priority: 'high',
    status: 'needs_verification',
    confidence: 0.88,
    anchorType: 'page-xhtml',
    blockId: null,
    spanStart: 10,
    spanEnd: 38,
    quoteHash: 'h'.repeat(64),
    quoteExcerpt: 'The launch is blocked on pricing.',
    reason: 'Pricing is still unapproved.',
    nextStep: 'Confirm the pricing owner signs off.',
    authorAccountId: null,
    authorSource: 'version_history',
    createdAt: NOW,
    supersededBy: null,
    ...overrides,
  };
}

async function harness({ config = { 'jira.project_key': 'ENG' }, annotations = [finding()], canReadDocument = async () => true } = {}) {
  const documentRepository = new InMemoryDocumentRepository();
  const annotationRepository = new InMemoryAnnotationRepository({ documentRepository });
  const configRepository = new InMemoryConfigRepository(config);
  await documentRepository.upsert({
    documentId: 'doc-1',
    sourceKind: 'page',
    spaceKey: 'solenym',
    spaceId: '1',
    title: 'Launch plan',
    currentVersion: 4,
    analyzedVersion: 3,
    indexState: 'indexed',
    updatedAt: NOW,
  });
  for (const entry of annotations) await annotationRepository.upsertAnalysis(entry);

  const calls = [];
  const linkCalls = [];
  const jiraClient = {
    calls,
    linkCalls,
    createIssue: async (issue) => {
      calls.push(issue);
      return { key: 'ENG-42', id: '10042', url: 'https://site.atlassian.net/browse/ENG-42' };
    },
    linkIssueToPage: async (link) => {
      linkCalls.push(link);
      return true;
    },
  };

  return { documentRepository, annotationRepository, configRepository, jiraClient, calls, linkCalls, canReadDocument };
}

test('an explicit handoff creates one task as the actor and records the link + audit event', async () => {
  const h = await harness({ config: { 'jira.project_key': 'ENG', 'jira.issue_type': 'Bug' } });

  const result = await createJiraIssue({
    annotationId: 'ann-1',
    actorAccountId: 'acc-reviewer',
    at: NOW,
    siteUrl: 'https://one-atlas-magy.atlassian.net/wiki',
    ...h,
  });

  assert.equal(result.ok, true);
  assert.equal(result.existing, false);
  assert.equal(result.link.key, 'ENG-42');
  assert.equal(result.link.url, 'https://site.atlassian.net/browse/ENG-42');

  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].projectKey, 'ENG');
  assert.equal(h.calls[0].issueType, 'Bug');
  assert.match(h.calls[0].summary, /Docwiz High Risk: Launch plan/);
  assert.match(h.calls[0].description, /The launch is blocked on pricing/);
  assert.match(h.calls[0].description, /Why it matters: Pricing is still unapproved/);
  assert.match(h.calls[0].description, /Suggested next step: Confirm the pricing owner signs off/);
  assert.match(h.calls[0].description, /Page link: https:\/\/one-atlas-magy\.atlassian\.net\/wiki\/spaces\/solenym\/pages\/doc-1/);
  assert.match(h.calls[0].description, /Edited by \(page history account id\): not recorded/);
  assert.equal(h.linkCalls.length, 1, 'a clickable Jira remote link is added to the page');
  assert.equal(
    h.linkCalls[0].url,
    'https://one-atlas-magy.atlassian.net/wiki/spaces/solenym/pages/doc-1',
  );
  assert.equal(h.linkCalls[0].title, 'Launch plan');

  const links = await h.annotationRepository.listLinks('ann-1');
  assert.equal(links.length, 1);
  assert.equal(links[0].targetType, 'jira_issue');
  assert.equal(links[0].relation, 'tracked_by');
  assert.equal(links[0].targetId, 'ENG-42');

  const events = await h.annotationRepository.listEvents('ann-1');
  const linked = events.filter((event) => event.eventType === 'linked');
  assert.equal(linked.length, 1);
  assert.equal(linked[0].actorAccountId, 'acc-reviewer');
  assert.equal(linked[0].actorKind, 'user');
  assert.equal(linked[0].payload.issueKey, 'ENG-42');
  assert.equal(linked[0].payload.projectKey, 'ENG');
  assert.equal(linked[0].payload.issueType, 'Bug');
});

test('without a supplied site URL the remote link still points back to the Confluence page', async () => {
  const h = await harness();

  const result = await createJiraIssue({
    annotationId: 'ann-1',
    actorAccountId: 'acc-reviewer',
    at: NOW,
    ...h,
  });

  assert.equal(result.ok, true);
  assert.equal(result.link.remoteLink, true);
  assert.equal(
    h.linkCalls[0].url,
    'https://site.atlassian.net/wiki/spaces/solenym/pages/doc-1',
    'derived from the created Jira issue origin',
  );
  const linked = (await h.annotationRepository.listEvents('ann-1')).find((event) => event.eventType === 'linked');
  assert.equal(linked.payload.pageUrl, 'https://site.atlassian.net/wiki/spaces/solenym/pages/doc-1');
  assert.equal(linked.payload.remoteLink, true);
});

test('a failed remote link does not lose the created task or its finding link', async () => {
  const h = await harness();
  h.jiraClient.linkIssueToPage = async () => {
    throw Object.assign(new Error('remote link 500'), { code: 'JIRA_REQUEST_FAILED' });
  };

  const result = await createJiraIssue({
    annotationId: 'ann-1',
    actorAccountId: 'acc-reviewer',
    at: NOW,
    siteUrl: 'https://one-atlas-magy.atlassian.net/wiki',
    ...h,
  });

  assert.equal(result.ok, true);
  assert.equal(result.link.remoteLink, false);
  assert.equal((await h.annotationRepository.listLinks('ann-1')).length, 1);
});

test('a second click reuses the existing Jira task instead of creating a duplicate', async () => {
  const h = await harness();
  const input = {
    annotationId: 'ann-1',
    actorAccountId: 'acc-reviewer',
    at: NOW,
    siteUrl: 'https://one-atlas-magy.atlassian.net/wiki',
    ...h,
  };

  const first = await createJiraIssue(input);
  const second = await createJiraIssue({ ...input, at: new Date(NOW.getTime() + 5000) });

  assert.equal(first.existing, false);
  assert.equal(second.ok, true);
  assert.equal(second.existing, true);
  assert.equal(second.link.key, 'ENG-42');
  assert.equal(second.link.url, 'https://site.atlassian.net/browse/ENG-42');
  assert.equal(h.calls.length, 1, 'no second Jira issue is created');
  assert.equal((await h.annotationRepository.listLinks('ann-1')).length, 1);
  assert.equal(
    (await h.annotationRepository.listEvents('ann-1')).filter((event) => event.eventType === 'linked').length,
    1,
  );
});

test('no configured Jira project means no client call and a clear reason', async () => {
  const h = await harness({ config: {} });

  const result = await createJiraIssue({
    annotationId: 'ann-1',
    actorAccountId: 'acc-reviewer',
    at: NOW,
    ...h,
  });

  assert.deepEqual(result, { ok: false, reason: 'jira_not_configured', annotationId: 'ann-1' });
  assert.equal(h.calls.length, 0);
  assert.deepEqual(await h.annotationRepository.listLinks('ann-1'), []);
});

test('a reviewer who cannot read the page cannot create a Jira task for it', async () => {
  const h = await harness({ canReadDocument: async () => false });

  await assert.rejects(
    () =>
      createJiraIssue({
        annotationId: 'ann-1',
        actorAccountId: 'acc-reviewer',
        at: NOW,
        ...h,
      }),
    (error) => error.code === 'NOT_AUTHORIZED',
  );
  assert.equal(h.calls.length, 0);
  assert.deepEqual(await h.annotationRepository.listLinks('ann-1'), []);
});

test('a Jira failure is thrown before any link is recorded', async () => {
  const h = await harness();
  h.jiraClient.createIssue = async () => {
    throw Object.assign(new Error('Jira request failed with 403'), { code: 'JIRA_REQUEST_FAILED', status: 403 });
  };

  await assert.rejects(
    () =>
      createJiraIssue({
        annotationId: 'ann-1',
        actorAccountId: 'acc-reviewer',
        at: NOW,
        ...h,
      }),
    /403/,
  );
  assert.deepEqual(await h.annotationRepository.listLinks('ann-1'), []);
  assert.equal(
    (await h.annotationRepository.listEvents('ann-1')).filter((event) => event.eventType === 'linked').length,
    0,
  );
});

test('if the Jira task is created but its link cannot be saved, the error names the task', async () => {
  const h = await harness();
  h.annotationRepository.recordLink = async () => {
    throw new Error('database timeout');
  };

  await assert.rejects(
    () =>
      createJiraIssue({
        annotationId: 'ann-1',
        actorAccountId: 'acc-reviewer',
        at: NOW,
        ...h,
      }),
    (error) => error.code === 'JIRA_LINK_NOT_SAVED' && /ENG-42/.test(error.message) && /database timeout/.test(error.message),
  );
});

test('the Jira draft is honest about missing prose and flags a page that moved on', () => {
  const draft = buildJiraIssueDraft({
    annotation: finding({ reason: null, nextStep: null }),
    document: { title: 'Launch plan', spaceKey: 'solenym', currentVersion: 5, analyzedVersion: 3 },
    siteUrl: 'https://one-atlas-magy.atlassian.net/wiki',
  });

  assert.match(draft.description, /Why it matters: Not recorded/);
  assert.match(draft.description, /No action suggested by the analysis/);
  assert.match(draft.description, /page is now at version 5, newer than the analyzed version 3/);
  assert.match(draft.summary, /Docwiz High Risk: Launch plan/);
});

test('createJiraIssue requires an actor because the handoff is attributed', async () => {
  const h = await harness();

  await assert.rejects(
    () =>
      createJiraIssue({
        annotationId: 'ann-1',
        actorAccountId: null,
        at: NOW,
        ...h,
      }),
    /actorAccountId/,
  );
});
