import { CONFIDENCE_FLOOR_KEY, MAX_FINDINGS_KEY, readAnalysisSettings, readDailyTokenBudget } from '../analysis-settings.js';
import { DAILY_TOKEN_BUDGET_KEY } from '../budget.js';
import { EXCLUDED_SPACES_KEY, INDEX_SPACES_KEY, isSpaceExcluded, parseExcludedSpaces, parseIndexedSpaces } from '../corpus.js';
import { assertInstant } from '../instant.js';
import { DEFAULT_STALE_AFTER_MS } from './index-space.js';
import {
  JIRA_ISSUE_TYPE_KEY,
  JIRA_PROJECT_KEY,
  MAX_JIRA_ISSUE_TYPE_LENGTH,
  isValidJiraProjectKey,
  normaliseJiraProjectKey,
  readJiraSettings,
} from '../jira-settings.js';
import { enqueueCrawl } from './enqueue-crawl.js';
import { stopKey } from './index-space.js';

/**
 * The admin surface's whole data layer: what the screen shows, what saving means, and how a crawl
 * is started or stopped.
 *
 * Everything here is a short read or write, because it runs inside a resolver's 25-second budget.
 * The crawl itself is a consumer (see handlers/consumers/index-space.js); this module only asks
 * for it. Nothing in this file decides *when* to index — that is the admin's decision, and the
 * product rule is that installing the app never starts a crawl on its own.
 */

export const INSTALLED_BY_KEY = 'install.installed_by';
export const INSTALLED_AT_KEY = 'install.installed_at';

/**
 * The install moment: record who installed the app, and nothing else.
 *
 * This is the one place where doing less is the feature. An app that starts crawling 10,000 pages
 * the second it is installed spends someone else's credits before they have read a single screen;
 * so the install writes two config rows and the admin's first decision stays their own.
 */
export async function recordInstall({ event = {}, configRepository, now = new Date() }) {
  assertInstant(now, 'recordInstall now');

  // The platform sends `installerAccountId` at the top level; the context copy is the fallback
  // for the other product's payload shape.
  const installer = event?.installerAccountId ?? event?.context?.installerAccountId ?? null;

  await configRepository.set(INSTALLED_BY_KEY, installer ? String(installer) : 'unknown', now);
  await configRepository.set(INSTALLED_AT_KEY, now.toISOString(), now);

  return { installedBy: installer };
}

/**
 * The screen's payload.
 *
 * `spaces` is the union of what Confluence lists and what is already configured, because a space
 * that was selected before a permission change must still be visible — otherwise the admin cannot
 * deselect the very space they can no longer read. A listing failure is reported rather than
 * thrown: an admin who cannot reach Confluence should still be able to edit caps and exclusions.
 */
export async function readSettings({
  configRepository,
  spaceRepository = null,
  documentRepository = null,
  spaceSource = null,
  llmUsageRepository = null,
  now = new Date(),
}) {
  assertInstant(now, 'readSettings now');

  const [indexedValue, excludedValue] = await Promise.all([
    configRepository.get(INDEX_SPACES_KEY),
    configRepository.get(EXCLUDED_SPACES_KEY),
  ]);
  const selected = parseIndexedSpaces(indexedValue);
  const excluded = parseExcludedSpaces(excludedValue);

  let listed = [];
  let listingError = null;
  let listingTruncated = false;
  if (spaceSource) {
    try {
      const listing = await spaceSource.listSpaces();
      listed = listing?.items ?? [];
      // The source caps its own walk so a huge site cannot hold a resolver open; a non-null
      // cursor is the honest signal that this is not the whole site.
      listingTruncated = Boolean(listing?.nextCursor);
    } catch (error) {
      listingError = error.message;
    }
  }

  const known = new Set(listed.map((space) => space.spaceKey));
  const configured = [...new Set([...selected, ...excluded])].filter((key) => !known.has(key));

  const spaces = [
    ...listed.map((space) => ({ ...space, listed: true })),
    ...configured.map((spaceKey) => ({ spaceId: null, spaceKey, name: spaceKey, type: null, listed: false })),
  ];

  const rows = await Promise.all(
    spaces.map(async (space) => ({
      spaceKey: space.spaceKey,
      spaceId: space.spaceId,
      name: space.name,
      type: space.type,
      listed: space.listed,
      selected: selected.includes(space.spaceKey),
      excluded: isSpaceExcluded(space.spaceKey, excluded),
      ...(await readSpaceProgress({ spaceKey: space.spaceKey, spaceRepository, documentRepository, configRepository, now })),
    })),
  );

  const [storedConfidenceFloor, storedMaxFindings] = await Promise.all([
    configRepository.get(CONFIDENCE_FLOOR_KEY),
    configRepository.get(MAX_FINDINGS_KEY),
  ]);

  // Today's token spend from the ledger, so the admin sees usage against the budget field
  // rather than configuring a cap blind. One grouped query; a failure here must not stop
  // the settings screen from rendering, so usage degrades to zero.
  let usageBySpace = {};
  if (llmUsageRepository && typeof llmUsageRepository.tokensBySpaceForDay === 'function') {
    try {
      usageBySpace = (await llmUsageRepository.tokensBySpaceForDay({ dayStart: now })) ?? {};
    } catch {
      usageBySpace = {};
    }
  }
  const selectedLower = new Set(selected.map((key) => key.toLowerCase()));
  const usageToday = {
    totalTokens: Object.values(usageBySpace).reduce((sum, value) => sum + Number(value || 0), 0),
    selectedTokens: Object.entries(usageBySpace)
      .filter(([spaceKey]) => selectedLower.has(spaceKey.toLowerCase()))
      .reduce((sum, [, value]) => sum + Number(value || 0), 0),
  };

  return {
    spaces: rows,
    selected,
    excluded,
    // What the pipeline will actually use, defaults included. Shown as help text so an empty box
    // is not a mystery.
    defaults: await readAnalysisSettings({ configRepository }),
    // What is stored, so the boxes can stay empty when nothing was configured. An empty box means
    // "delete the key and fall back", which is not the same as writing the default value down.
    stored: {
      confidenceFloor: storedConfidenceFloor === null || storedConfidenceFloor === '' ? null : storedConfidenceFloor,
      maxFindings: storedMaxFindings === null || storedMaxFindings === '' ? null : storedMaxFindings,
      dailyTokenBudget: await readDailyTokenBudget({ configRepository }),
    },
    // Jira handoff target: configured here, used only when a reviewer clicks Create Jira task.
    jira: await readJiraSettings({ configRepository }),
    listingError,
    listingTruncated,
    usageToday,
  };
}

/**
 * Whether a row has been touched inside the window a live crawl keeps updating it. A consumer that
 * was killed mid-run (a deploy, a timeout) leaves `state = indexing` and `last_run_state = running`
 * behind with no process to clear them, so age is the only evidence that the run is dead.
 */
function isFresh(updatedAt, now, staleAfterMs = DEFAULT_STALE_AFTER_MS) {
  const stamp = updatedAt instanceof Date ? updatedAt : updatedAt ? new Date(updatedAt) : null;
  if (!stamp || Number.isNaN(stamp.getTime())) return true;
  return now.getTime() - stamp.getTime() < staleAfterMs;
}

async function readSpaceProgress({ spaceKey, spaceRepository, documentRepository, configRepository, now = new Date() }) {
  const row = spaceRepository ? await spaceRepository.get(spaceKey) : null;
  const counts = documentRepository ? await documentRepository.countByState(spaceKey) : {};
  const stopped = configRepository ? await configRepository.get(stopKey(spaceKey)) : null;
  const state = row?.state ?? null;

  return {
    state,
    // An indexing row nobody is updating is a dead run, not a busy one. The screen needs to say
    // so, or the only visible symptom is two buttons that never come back.
    stalled: state === 'indexing' && !isFresh(row?.updatedAt, now),
    updatedAt: row?.updatedAt ?? null,
    lastRunState: row?.lastRunState ?? null,
    lastError: row?.lastError ?? null,
    lastFullRun: row?.lastFullRun ?? null,
    documentsIndexed: row?.documentsIndexed ?? 0,
    counts: {
      indexed: counts.indexed ?? 0,
      stale: counts.stale ?? 0,
      pending: counts.pending ?? 0,
      trashed: counts.trashed ?? 0,
    },
    stopRequested: stopped === '1',
  };
}

/**
 * Validates and writes the form. Rejections are returned rather than thrown so the screen can show
 * every problem at once instead of one per round trip.
 *
 * Saving never starts a crawl: the two are separate buttons on purpose, because a settings save
 * that spends credits is the kind of surprise an admin never forgives.
 */
export async function saveSettings({ configRepository, input = {}, now = new Date() }) {
  assertInstant(now, 'saveSettings now');

  const errors = {};
  const selected = normaliseKeys(input.selected, 'selected', errors);
  const excluded = normaliseKeys(input.excluded, 'excluded', errors);

  const overlap = selected.filter((key) => excluded.some((entry) => entry.toLowerCase() === key.toLowerCase()));
  if (overlap.length > 0) {
    errors.excluded = `Excluded and indexed at the same time: ${overlap.join(', ')}. An excluded space is never crawled.`;
  }

  const confidenceFloor = parseOptionalNumber(input.confidenceFloor, 'confidenceFloor', errors, {
    min: 0,
    max: 1,
    integer: false,
  });
  const maxFindings = parseOptionalNumber(input.maxFindings, 'maxFindings', errors, { min: 1, max: 100, integer: true });
  const dailyTokenBudget = parseOptionalNumber(input.dailyTokenBudget, 'dailyTokenBudget', errors, {
    min: 0,
    max: 100_000_000,
    integer: true,
  });

  // Jira fields are optional in old callers/tests: only update keys when the field was sent.
  const hasJiraProjectKey = Object.prototype.hasOwnProperty.call(input, 'jiraProjectKey');
  const hasJiraIssueType = Object.prototype.hasOwnProperty.call(input, 'jiraIssueType');

  let jiraProjectKey = null;
  if (hasJiraProjectKey) {
    jiraProjectKey = normaliseJiraProjectKey(input.jiraProjectKey) || null;
    if (jiraProjectKey && !isValidJiraProjectKey(jiraProjectKey)) {
      errors.jiraProjectKey = 'Use a Jira project key like ENG (letters, digits or underscores, starting with a letter).';
    }
  }

  let jiraIssueType = null;
  if (hasJiraIssueType) {
    jiraIssueType = input.jiraIssueType === null || input.jiraIssueType === undefined
      ? null
      : String(input.jiraIssueType).trim() || null;
    if (jiraIssueType && (jiraIssueType.length > MAX_JIRA_ISSUE_TYPE_LENGTH || /[\r\n\t]/.test(jiraIssueType))) {
      errors.jiraIssueType = `Issue type must be one line, at most ${MAX_JIRA_ISSUE_TYPE_LENGTH} characters.`;
    }
  }

  if (Object.keys(errors).length > 0) return { saved: false, errors };

  await configRepository.set(INDEX_SPACES_KEY, JSON.stringify(selected), now);
  await configRepository.set(EXCLUDED_SPACES_KEY, JSON.stringify(excluded), now);
  await writeOptional(configRepository, CONFIDENCE_FLOOR_KEY, confidenceFloor, now);
  await writeOptional(configRepository, MAX_FINDINGS_KEY, maxFindings, now);
  await writeOptional(configRepository, DAILY_TOKEN_BUDGET_KEY, dailyTokenBudget, now);
  if (hasJiraProjectKey) await writeOptional(configRepository, JIRA_PROJECT_KEY, jiraProjectKey, now);
  if (hasJiraIssueType) await writeOptional(configRepository, JIRA_ISSUE_TYPE_KEY, jiraIssueType, now);

  return {
    saved: true,
    errors: {},
    selected,
    excluded,
    confidenceFloor,
    maxFindings,
    dailyTokenBudget,
    ...(hasJiraProjectKey ? { jiraProjectKey } : {}),
    ...(hasJiraIssueType ? { jiraIssueType } : {}),
  };
}

function normaliseKeys(value, field, errors) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    errors[field] = 'Expected a list of space keys.';
    return [];
  }

  const keys = value.map((entry) => String(entry ?? '').trim()).filter((entry) => entry.length > 0);
  const invalid = keys.filter((key) => !/^[A-Za-z0-9_~.-]+$/.test(key));
  if (invalid.length > 0) errors[field] = `Not a space key: ${invalid.join(', ')}.`;

  return [...new Set(keys)];
}

/**
 * An empty box means "use the built-in default", so it deletes the key instead of writing a value
 * that would shadow the default with the same number.
 */
function parseOptionalNumber(value, field, errors, { min, max, integer }) {
  if (value === undefined || value === null || value === '') return null;

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    errors[field] = 'Must be a number.';
    return null;
  }
  if (integer && !Number.isInteger(parsed)) {
    errors[field] = 'Must be a whole number.';
    return null;
  }
  if (parsed < min || parsed > max) {
    errors[field] = `Must be between ${min} and ${max}.`;
    return null;
  }

  return parsed;
}

async function writeOptional(configRepository, key, value, now) {
  if (value === null) await configRepository.delete(key);
  else await configRepository.set(key, String(value), now);
}

/**
 * Asks the crawl consumer to index one space. Returns `already_running` when a run is in flight,
 * which is not an error — the button is idempotent and the UI shows the run it found.
 */
export async function startIndex({ spaceKey, configRepository, spaceRepository = null, queue, now = new Date() }) {
  assertInstant(now, 'startIndex now');
  if (!spaceKey) return { queued: false, reason: 'no_space_key' };

  const excluded = parseExcludedSpaces(await configRepository.get(EXCLUDED_SPACES_KEY));
  if (isSpaceExcluded(spaceKey, excluded)) return { queued: false, reason: 'space_excluded' };

  // Index is an explicit instruction about this space, so it enrols it rather than refusing:
  // a button on a row that answers "select this space first" is a dead end, and the selection
  // list exists to stop a *site-wide* default crawl, not to gate a named space.
  const selected = parseIndexedSpaces(await configRepository.get(INDEX_SPACES_KEY));
  const enrolled = selected.some((key) => key.toLowerCase() === String(spaceKey).toLowerCase());
  if (!enrolled) {
    await configRepository.set(INDEX_SPACES_KEY, JSON.stringify([...selected, String(spaceKey)]), now);
  }

  // Refuse only a run that is actually alive. A killed consumer leaves `running` on the row
  // forever, and refusing on the flag alone wedged the space: the UI disables Index while the
  // state says indexing, and the resolver refused to queue behind a process that no longer exists.
  const row = spaceRepository ? await spaceRepository.get(spaceKey) : null;
  if (row?.lastRunState === 'running' && isFresh(row?.updatedAt, now)) {
    return { queued: false, reason: 'already_running' };
  }

  // Clearing the flag here rather than in the consumer means a stop request that lands between
  // the click and the invocation cannot be swallowed by the next run. Blanked, not deleted: that
  // is what `indexSpace` writes when it consumes the flag, so both paths leave the same value.
  await configRepository.set(stopKey(spaceKey), '', now);
  return { ...(await enqueueCrawl({ spaceKey, queue, now })), enrolled: !enrolled };
}

/**
 * Halts at the next checkpoint. The crawl finishes the page it is on and saves its cursor, so
 * stopping costs at most one page of work and never leaves a half-written version behind.
 */
export async function stopIndex({ spaceKey, configRepository, now = new Date() }) {
  assertInstant(now, 'stopIndex now');
  if (!spaceKey) return { stopped: false, reason: 'no_space_key' };

  await configRepository.set(stopKey(spaceKey), '1', now);
  return { stopped: true, spaceKey };
}

export async function getProgress({ spaceKey, spaceRepository, documentRepository, configRepository, now = new Date() }) {
  if (!spaceKey) return { spaceKey: null };
  return { spaceKey, ...(await readSpaceProgress({ spaceKey, spaceRepository, documentRepository, configRepository, now })) };
}
