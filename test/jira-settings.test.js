import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readJiraSettings } from '../src/core/jira-settings.js';
import { readSettings, saveSettings } from '../src/core/use-cases/admin-settings.js';
import { InMemoryConfigRepository } from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T10:00:00.000Z');

test('Jira handoff is off until a project key is configured', async () => {
  const configRepository = new InMemoryConfigRepository();

  assert.deepEqual(await readJiraSettings({ configRepository }), {
    projectKey: null,
    issueType: null,
    defaultIssueType: 'Task',
    configured: false,
  });

  const settings = await readSettings({ configRepository, now: NOW });
  assert.equal(settings.jira.configured, false);
  assert.equal(settings.jira.projectKey, null);
});

test('saving settings normalises the Jira project key and stores the issue type', async () => {
  const configRepository = new InMemoryConfigRepository();

  const result = await saveSettings({
    configRepository,
    input: {
      selected: [],
      excluded: [],
      jiraProjectKey: ' eng ',
      jiraIssueType: ' Task ',
    },
    now: NOW,
  });

  assert.equal(result.saved, true);
  assert.equal(result.jiraProjectKey, 'ENG');
  assert.equal(result.jiraIssueType, 'Task');
  assert.equal(await configRepository.get('jira.project_key'), 'ENG');
  assert.equal(await configRepository.get('jira.issue_type'), 'Task');

  const settings = await readSettings({ configRepository, now: NOW });
  assert.deepEqual(settings.jira, {
    projectKey: 'ENG',
    issueType: 'Task',
    defaultIssueType: 'Task',
    configured: true,
  });
});

test('an emptied Jira key turns the handoff off without shadowing defaults', async () => {
  const configRepository = new InMemoryConfigRepository({
    'jira.project_key': 'ENG',
    'jira.issue_type': 'Bug',
  });

  const result = await saveSettings({
    configRepository,
    input: { selected: [], excluded: [], jiraProjectKey: '', jiraIssueType: '' },
    now: NOW,
  });

  assert.equal(result.saved, true);
  assert.equal(await configRepository.get('jira.project_key'), null);
  assert.equal(await configRepository.get('jira.issue_type'), null);
  assert.equal((await readJiraSettings({ configRepository })).configured, false);
});

test('invalid Jira settings are refused with the rest of the form and write nothing', async () => {
  const configRepository = new InMemoryConfigRepository({ 'jira.project_key': 'OLD' });

  const result = await saveSettings({
    configRepository,
    input: {
      selected: [],
      excluded: [],
      jiraProjectKey: 'not a key!',
      jiraIssueType: 'Task\nSecond line',
    },
    now: NOW,
  });

  assert.equal(result.saved, false);
  assert.ok(result.errors.jiraProjectKey);
  assert.ok(result.errors.jiraIssueType);
  assert.equal(await configRepository.get('jira.project_key'), 'OLD');
});

test('callers that omit Jira fields leave the stored Jira configuration untouched', async () => {
  const configRepository = new InMemoryConfigRepository({ 'jira.project_key': 'ENG' });

  await saveSettings({ configRepository, input: { selected: [], excluded: [] }, now: NOW });

  assert.equal(await configRepository.get('jira.project_key'), 'ENG');
});
