import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getProgress, readSettings, recordInstall, saveSettings, startIndex, stopIndex } from '../src/core/use-cases/admin-settings.js';
import { stopKey } from '../src/core/use-cases/index-space.js';
import { CONFIDENCE_FLOOR, MAX_FINDINGS_PER_PAGE } from '../src/core/calibrate.js';
import {
  InMemoryConfigRepository,
  InMemoryDocumentRepository,
  InMemoryLlmUsageRepository,
  InMemorySpaceRepository,
} from '../src/infrastructure/memory/repositories.js';

const NOW = new Date('2026-12-18T10:00:00.000Z');

function spaceSource(spaces) {
  return { listSpaces: async () => ({ items: spaces, nextCursor: null }) };
}

function queue() {
  const pushed = [];
  return { pushed, push: async (message) => pushed.push(message) };
}

function harness({ spaces = [], config = {}, state = null } = {}) {
  const configRepository = new InMemoryConfigRepository(config);
  const spaceRepository = new InMemorySpaceRepository();
  const documentRepository = new InMemoryDocumentRepository();

  if (state) spaceRepository.rows?.set?.('solenym', state);

  return {
    configRepository,
    spaceRepository,
    documentRepository,
    spaceSource: spaceSource(spaces),
    queue: queue(),
  };
}

test('the screen lists spaces with what the corpus already holds', async () => {
  const h = harness({
    spaces: [
      { spaceId: '4063244', spaceKey: 'solenym', name: 'Solenym', type: 'global' },
      { spaceId: '4063245', spaceKey: 'eng', name: 'Engineering', type: 'global' },
    ],
    config: { 'index.spaces': JSON.stringify(['solenym']), excluded_spaces: JSON.stringify(['eng']) },
  });
  await h.documentRepository.upsert({ documentId: '1', sourceKind: 'page', spaceKey: 'solenym', spaceId: '4063244', title: 'A', currentVersion: 1, indexState: 'indexed', updatedAt: NOW });
  await h.documentRepository.upsert({ documentId: '2', sourceKind: 'page', spaceKey: 'solenym', spaceId: '4063244', title: 'B', currentVersion: 1, indexState: 'trashed', updatedAt: NOW });

  const settings = await readSettings({ ...h, now: NOW });

  assert.deepEqual(settings.selected, ['solenym']);
  assert.deepEqual(settings.excluded, ['eng']);
  assert.deepEqual(
    settings.spaces.map((space) => [space.spaceKey, space.listed, space.selected, space.excluded, space.counts.indexed, space.counts.trashed]),
    [
      ['solenym', true, true, false, 1, 1],
      ['eng', true, false, true, 0, 0],
    ],
  );
  assert.deepEqual(settings.defaults, { confidenceFloor: CONFIDENCE_FLOOR, maxFindings: MAX_FINDINGS_PER_PAGE });
  assert.deepEqual(settings.stored, { confidenceFloor: null, maxFindings: null, dailyTokenBudget: null }, 'nothing stored yet, so the boxes stay empty');
  assert.equal(settings.listingError, null);
  assert.equal(settings.listingTruncated, false);
});

test('a picker that hit its own cap says the list is partial', async () => {
  const h = harness({ spaces: [{ spaceId: '1', spaceKey: 'solenym', name: 'Solenym', type: 'global' }] });
  h.spaceSource = { listSpaces: async () => ({ items: [{ spaceId: '1', spaceKey: 'solenym', name: 'Solenym', type: 'global' }], nextCursor: 'abc' }) };

  const settings = await readSettings({ ...h, now: NOW });

  assert.equal(settings.listingTruncated, true);
});

test('a space that is configured but no longer listed is still shown, so it can be deselected', async () => {
  const h = harness({ spaces: [], config: { 'index.spaces': JSON.stringify(['gone']) } });

  const settings = await readSettings({ ...h, now: NOW });

  assert.deepEqual(settings.spaces.map((space) => [space.spaceKey, space.listed, space.selected]), [['gone', false, true]]);
});

test('a Confluence listing failure still renders the screen and says so', async () => {
  const h = harness({ config: { 'index.spaces': JSON.stringify(['solenym']) } });
  h.spaceSource = {
    listSpaces: async () => {
      throw new Error('403 forbidden');
    },
  };

  const settings = await readSettings({ ...h, now: NOW });

  assert.equal(settings.listingError, '403 forbidden');
  assert.deepEqual(settings.spaces.map((space) => space.spaceKey), ['solenym']);
});

test('saving writes the space list, the exclusions and the caps', async () => {
  const h = harness();

  const result = await saveSettings({
    configRepository: h.configRepository,
    input: { selected: ['solenym', 'solenym', ' eng '], excluded: ['hr'], confidenceFloor: '0.7', maxFindings: '12', dailyTokenBudget: '0' },
    now: NOW,
  });

  assert.equal(result.saved, true);
  assert.deepEqual(JSON.parse(await h.configRepository.get('index.spaces')), ['solenym', 'eng'], 'trimmed and deduplicated');
  assert.deepEqual(JSON.parse(await h.configRepository.get('excluded_spaces')), ['hr']);
  assert.equal(await h.configRepository.get('analysis.confidence_floor'), '0.7');
  assert.equal(await h.configRepository.get('analysis.max_findings_per_page'), '12');
  assert.equal(await h.configRepository.get('analysis.daily_token_budget'), '0', 'zero is a real cap, not an empty box');
});

test('an emptied box deletes the key instead of shadowing the default', async () => {
  const h = harness({ config: { 'analysis.confidence_floor': '0.9', 'analysis.max_findings_per_page': '3' } });

  await saveSettings({ configRepository: h.configRepository, input: { selected: [], excluded: [], confidenceFloor: '', maxFindings: '', dailyTokenBudget: '' }, now: NOW });

  assert.equal(await h.configRepository.get('analysis.confidence_floor'), null);
  assert.equal(await h.configRepository.get('analysis.max_findings_per_page'), null);
  assert.equal(await h.configRepository.get('analysis.daily_token_budget'), null);
});

test('invalid input is refused in one pass and nothing is written', async () => {
  const h = harness();

  const result = await saveSettings({
    configRepository: h.configRepository,
    input: { selected: ['solenym'], excluded: ['SOLENYM'], confidenceFloor: '2', maxFindings: '1.5', dailyTokenBudget: '-4' },
    now: NOW,
  });

  assert.equal(result.saved, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['confidenceFloor', 'dailyTokenBudget', 'excluded', 'maxFindings']);
  assert.equal(await h.configRepository.get('index.spaces'), null, 'a rejected save writes nothing at all');
});

test('starting a crawl enqueues the space and clears a previous stop', async () => {
  const h = harness({ config: { 'index.spaces': JSON.stringify(['solenym']), [stopKey('solenym')]: '1' } });

  const result = await startIndex({ ...h, spaceKey: 'solenym', now: NOW });

  assert.equal(result.queued, true);
  assert.deepEqual(h.queue.pushed, [{ body: { spaceKey: 'solenym', requestedAt: NOW.toISOString(), requestedBy: null } }]);
  assert.equal(await h.configRepository.get(stopKey('solenym')), '', 'blanked, the same value the crawl writes when it consumes the flag');
});

test('a crawl is refused for an excluded space or one already running', async () => {
  const excluded = harness({ config: { excluded_spaces: JSON.stringify(['hr']) } });
  assert.deepEqual(await startIndex({ ...excluded, spaceKey: 'hr', now: NOW }), { queued: false, reason: 'space_excluded' });

  const running = harness({ config: { 'index.spaces': JSON.stringify(['solenym']) } });
  running.spaceRepository.get = async () => ({
    spaceKey: 'solenym',
    lastRunState: 'running',
    updatedAt: new Date(NOW.getTime() - 60 * 1000),
  });
  assert.deepEqual(await startIndex({ ...running, spaceKey: 'solenym', now: NOW }), { queued: false, reason: 'already_running' });
  assert.deepEqual(running.queue.pushed, [], 'nothing is queued when the claim would be refused anyway');
});

test('pressing Index enrols the space it names instead of refusing it', async () => {
  // The button sits on a row, so it is an instruction about that space. Refusing with
  // "select this space first" made the only visible control on the row a dead end.
  const h = harness({ config: { 'index.spaces': JSON.stringify(['solenym']) } });

  const result = await startIndex({ ...h, spaceKey: 'eng', now: NOW });

  assert.equal(result.queued, true);
  assert.equal(result.enrolled, true);
  assert.deepEqual(JSON.parse(await h.configRepository.get('index.spaces')), ['solenym', 'eng']);
});

test('indexing a space that is already enrolled does not rewrite the list', async () => {
  const h = harness({ config: { 'index.spaces': JSON.stringify(['solenym']) } });

  const result = await startIndex({ ...h, spaceKey: 'SOLENYM', now: NOW });

  assert.equal(result.queued, true);
  assert.equal(result.enrolled, false, 'case-insensitive match is the same space');
  assert.deepEqual(JSON.parse(await h.configRepository.get('index.spaces')), ['solenym']);
});

test('an install with no selection still indexes the space an admin names', async () => {
  const h = harness();

  const result = await startIndex({ ...h, spaceKey: 'solenym', now: NOW });

  assert.equal(result.queued, true);
  assert.deepEqual(JSON.parse(await h.configRepository.get('index.spaces')), ['solenym'], 'one space, never every space');
});

test('a dead run does not block the next crawl', async () => {
  // The consumer was killed mid-run (deploy, timeout): the row still says running, but nothing has
  // touched it for longer than a live crawl ever would. Refusing here wedged the space forever.
  const stale = harness({ config: { 'index.spaces': JSON.stringify(['solenym']) } });
  stale.spaceRepository.get = async () => ({
    spaceKey: 'solenym',
    lastRunState: 'running',
    state: 'indexing',
    updatedAt: new Date(NOW.getTime() - 40 * 60 * 1000),
  });

  const result = await startIndex({ ...stale, spaceKey: 'solenym', now: NOW });

  assert.equal(result.queued, true, 'a run older than the stale window may be replaced');
  assert.equal(stale.queue.pushed.length, 1);
});

test('a live run is still refused', async () => {
  const live = harness({ config: { 'index.spaces': JSON.stringify(['solenym']) } });
  live.spaceRepository.get = async () => ({
    spaceKey: 'solenym',
    lastRunState: 'running',
    state: 'indexing',
    updatedAt: new Date(NOW.getTime() - 60 * 1000),
  });

  assert.deepEqual(await startIndex({ ...live, spaceKey: 'solenym', now: NOW }), {
    queued: false,
    reason: 'already_running',
  });
  assert.deepEqual(live.queue.pushed, []);
});

test('the screen tells a stalled run apart from a live one', async () => {
  const h = harness({
    spaces: [{ spaceId: '4063244', spaceKey: 'solenym', name: 'Solenym', type: 'global' }],
    config: { 'index.spaces': JSON.stringify(['solenym']) },
    state: {
      spaceKey: 'solenym',
      spaceId: '4063244',
      source: 'confluence',
      state: 'indexing',
      cursorDocumentId: 'token',
      documentsIndexed: 3,
      lastRunState: 'running',
      updatedAt: new Date(NOW.getTime() - 45 * 60 * 1000),
    },
  });

  const settings = await readSettings({ ...h, now: NOW });

  assert.equal(settings.spaces[0].state, 'indexing');
  assert.equal(settings.spaces[0].stalled, true, 'no progress inside the window means the run is dead');
});

test('a run that is still updating is not called stalled', async () => {
  const h = harness({
    spaces: [{ spaceId: '4063244', spaceKey: 'solenym', name: 'Solenym', type: 'global' }],
    config: { 'index.spaces': JSON.stringify(['solenym']) },
    state: {
      spaceKey: 'solenym',
      spaceId: '4063244',
      source: 'confluence',
      state: 'indexing',
      cursorDocumentId: 'token',
      documentsIndexed: 3,
      lastRunState: 'running',
      updatedAt: new Date(NOW.getTime() - 60 * 1000),
    },
  });

  const settings = await readSettings({ ...h, now: NOW });

  assert.equal(settings.spaces[0].stalled, false);
});

test('progress polling answers without a clock being passed in', async () => {
  // The screen polls this while a crawl runs. It used to throw here for want of a `now`, which the
  // screen reported as "something went wrong" and read as a failed index.
  const h = harness({
    state: {
      spaceKey: 'solenym',
      spaceId: '4063244',
      source: 'confluence',
      state: 'indexing',
      cursorDocumentId: 'token',
      documentsIndexed: 1,
      lastRunState: 'running',
      updatedAt: NOW,
    },
  });

  const progress = await getProgress({ ...h, spaceKey: 'solenym' });

  assert.equal(progress.state, 'indexing');
  assert.equal(typeof progress.stalled, 'boolean');
  assert.deepEqual(progress.counts, { indexed: 0, stale: 0, pending: 0, trashed: 0 });
});

test('stopping writes the flag the crawl checks between pages', async () => {
  const h = harness();

  const result = await stopIndex({ configRepository: h.configRepository, spaceKey: 'solenym', now: NOW });

  assert.equal(result.stopped, true);
  assert.equal(await h.configRepository.get(stopKey('solenym')), '1');
  assert.equal((await getProgress({ ...h, spaceKey: 'solenym' })).stopRequested, true);
});

test('progress reads the space row and the document counts, not memory', async () => {
  const h = harness();
  h.spaceRepository.get = async () => ({
    spaceKey: 'solenym',
    state: 'indexing',
    lastRunState: 'running',
    documentsIndexed: 12,
    lastFullRun: NOW.toISOString(),
    lastError: null,
  });
  await h.documentRepository.upsert({ documentId: '1', sourceKind: 'page', spaceKey: 'solenym', spaceId: '1', title: 'A', currentVersion: 1, indexState: 'indexed', updatedAt: NOW });
  await h.documentRepository.upsert({ documentId: '2', sourceKind: 'page', spaceKey: 'solenym', spaceId: '1', title: 'B', currentVersion: 1, indexState: 'stale', updatedAt: NOW });

  const progress = await getProgress({ ...h, spaceKey: 'solenym' });

  assert.equal(progress.lastRunState, 'running');
  assert.equal(progress.documentsIndexed, 12);
  assert.deepEqual(progress.counts, { indexed: 1, stale: 1, pending: 0, trashed: 0 });
  assert.equal(progress.stopRequested, false);
});

test('the install moment records the installer and starts nothing', async () => {
  const configRepository = new InMemoryConfigRepository();
  const queue = { pushed: [], push: async (message) => queue.pushed.push(message) };

  const result = await recordInstall({
    event: { installerAccountId: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2' },
    configRepository,
    now: NOW,
  });

  assert.deepEqual(result, { installedBy: '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2' });
  assert.equal(await configRepository.get('install.installed_by'), '712020:25dd1a4c-d60c-4b19-bd2d-66a60d32a3f2');
  assert.equal(await configRepository.get('install.installed_at'), NOW.toISOString());
  assert.equal(await configRepository.get('index.spaces'), null, 'installing selects no space');
  assert.deepEqual(queue.pushed, [], 'installing queues no crawl');
});

test('an install payload with no installer is recorded as unknown, not dropped', async () => {
  const configRepository = new InMemoryConfigRepository();

  await recordInstall({ event: {}, configRepository, now: NOW });

  assert.equal(await configRepository.get('install.installed_by'), 'unknown');
});

test('the screen reports today’s token usage for selected and all spaces', async () => {
  const h = harness({
    spaces: [
      { spaceId: '4063244', spaceKey: 'solenym', name: 'Solenym', type: 'global' },
      { spaceId: '4063245', spaceKey: 'eng', name: 'Engineering', type: 'global' },
    ],
    config: { 'index.spaces': JSON.stringify(['solenym']), 'analysis.daily_token_budget': '500000' },
  });
  const llmUsageRepository = new InMemoryLlmUsageRepository();
  await llmUsageRepository.record({
    id: 'u1',
    documentId: '1',
    spaceKey: 'solenym',
    tokensIn: 100,
    tokensOut: 50,
    at: NOW,
  });
  await llmUsageRepository.record({
    id: 'u2',
    documentId: '2',
    spaceKey: 'eng',
    tokensIn: 300,
    tokensOut: 0,
    at: NOW,
  });
  await llmUsageRepository.record({
    id: 'u3',
    documentId: '3',
    spaceKey: 'solenym',
    tokensIn: 999,
    tokensOut: 0,
    at: new Date('2026-12-17T10:00:00.000Z'),
  });

  const settings = await readSettings({ ...h, llmUsageRepository, now: NOW });

  assert.deepEqual(settings.usageToday, { totalTokens: 450, selectedTokens: 150 });
  assert.equal(settings.stored.dailyTokenBudget, 500000);
});

