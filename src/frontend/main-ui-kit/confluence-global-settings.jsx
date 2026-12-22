import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Checkbox,
  DynamicTable,
  ErrorMessage,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  Tooltip,
} from '@forge/react';
import { invoke } from '@forge/bridge';

import { errorMessage, reasonText } from './messages.js';
import { pollOutcome } from './polling.js';

const RUN_APPEARANCE = {
  running: 'inprogress',
  complete: 'success',
  partial: 'moved',
  stopped: 'moved',
  failed: 'removed',
  stopping: 'moved',
  indexing: 'inprogress',
  stalled: 'removed',
  idle: 'default',
};

class RenderBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <SectionMessage appearance="error" title="This screen failed to render">
          {String(this.state.error?.message ?? this.state.error)}
        </SectionMessage>
      );
    }

    return this.props.children;
  }
}

const App = () => {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busySpace, setBusySpace] = useState(null);
  // Which action is in flight for that space. Without it a Stop relabels the Index button
  // "Starting…", which reads as though the two buttons did the same thing.
  const [busyAction, setBusyAction] = useState(null);
  // The form is local until Save: a checkbox that wrote on click would index a space before the
  // admin had a chance to look at the rest of the screen.
  const [selected, setSelected] = useState([]);
  const [excluded, setExcluded] = useState([]);
  const [confidenceFloor, setConfidenceFloor] = useState('');
  const [maxFindings, setMaxFindings] = useState('');
  const [dailyTokenBudget, setDailyTokenBudget] = useState('');
  const [jiraProjectKey, setJiraProjectKey] = useState('');
  const [jiraIssueType, setJiraIssueType] = useState('');
  // Which Jira fields the admin actually touched. The save sends the whole form, so an untouched
  // empty field used to arrive as "clear this" and wipe a working handoff whenever anything else
  // on the screen was saved.
  const [jiraEdited, setJiraEdited] = useState({ projectKey: false, issueType: false });

  const apply = useCallback((next) => {
    setSettings(next);
    setSelected(next.selected);
    setExcluded(next.excluded);
    setConfidenceFloor(next.stored?.confidenceFloor == null ? '' : String(next.stored.confidenceFloor));
    setMaxFindings(next.stored?.maxFindings == null ? '' : String(next.stored.maxFindings));
    setDailyTokenBudget(next.stored?.dailyTokenBudget == null ? '' : String(next.stored.dailyTokenBudget));
    setJiraProjectKey(next.jira?.projectKey ?? '');
    setJiraIssueType(next.jira?.issueType ?? '');
    setJiraEdited({ projectKey: false, issueType: false });
  }, []);

  const load = useCallback(
    () =>
      invoke('getSettings')
        .then((next) => {
          setError(null);
          apply(next);
        })
        .catch((cause) => setError(errorMessage(cause))),
    [apply],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Poll while a crawl is live, plus a bounded watch on any space the admin just started: the
  // consumer needs a moment to flip `state` to `indexing`, and the counts are only interesting
  // while the run is moving. A screen that polls a settled site forever is noise in the logs.
  const [watching, setWatching] = useState([]);
  const indexing = (settings?.spaces ?? []).filter((space) => space.state === 'indexing').map((space) => space.spaceKey);
  const polled = [...new Set([...watching, ...indexing])];

  useEffect(() => {
    if (polled.length === 0) return undefined;

    let ticks = 0;
    let cancelled = false;
    // A space is only settled after it has actually been seen active (indexing/running), or
    // after a short grace period if the consumer never picked the queued crawl up. Settling on
    // the very first idle poll stopped the watch before `indexing` appeared and froze progress.
    const started = new Set();
    const timer = setInterval(async () => {
      if (cancelled) return;
      ticks += 1;
      const settled = [];
      for (const spaceKey of polled) {
        try {
          const progress = await invoke('getProgress', { spaceKey });
          if (cancelled) return;
          setSettings((current) =>
            current
              ? {
                  ...current,
                  spaces: current.spaces.map((row) => (row.spaceKey === spaceKey ? { ...row, ...progress } : row)),
                }
              : current,
          );
          const outcome = pollOutcome({ progress, wasStarted: started.has(spaceKey), ticks, graceTicks: 5 });
          if (outcome.started) started.add(spaceKey);
          if (outcome.settled) settled.push(spaceKey);
        } catch {
          // A transient resolver failure must not leave the screen spinning forever.
          if (ticks >= 10) settled.push(spaceKey);
        }
      }
      if (settled.length > 0) setWatching((current) => current.filter((key) => !settled.includes(key)));
      if (ticks >= 40) setWatching([]);
    }, 3000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [polled.join(',')]);

  const clearFieldError = (field) =>
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });

  // Confluence space keys are compared case-insensitively everywhere else in the app, so the
  // checkboxes must be too: a saved `SOLENYM` against a listed `solenym` otherwise renders as an
  // unticked box over a selected space, which is how the buttons ended up looking dead.
  const hasSpace = (list, spaceKey) =>
    (list ?? []).some((key) => String(key).toLowerCase() === String(spaceKey).toLowerCase());

  const toggle = (setList, spaceKey) => {
    // A selection/exclusion conflict is reported against one of these fields; either checkbox
    // changing can resolve or alter it, so both messages clear together.
    setFieldErrors((current) => {
      if (!current.selected && !current.excluded) return current;
      const next = { ...current };
      delete next.selected;
      delete next.excluded;
      return next;
    });
    setList((current) =>
      hasSpace(current, spaceKey)
        ? current.filter((key) => String(key).toLowerCase() !== String(spaceKey).toLowerCase())
        : [...current, spaceKey],
    );
  };

  // One write path for both buttons: Save, and the implicit save an Index click needs when the
  // selection on screen has not been accepted by the server yet.
  const persist = async () => {
    const result = await invoke('saveSettings', {
      selected,
      excluded,
      confidenceFloor,
      maxFindings,
      dailyTokenBudget,
      ...(jiraEdited.projectKey ? { jiraProjectKey } : {}),
      ...(jiraEdited.issueType ? { jiraIssueType } : {}),
    });

    if (!result.saved) {
      setFieldErrors(result.errors ?? {});
      return false;
    }

    setSettings((current) => (current ? { ...current, selected: result.selected ?? selected } : current));
    return true;
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    setFieldErrors({});
    try {
      if (!(await persist())) return;
      setNotice(`Saved. ${selected.length} space(s) selected. Nothing is crawled until you press Index.`);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const control = async (action, spaceKey) => {
    setBusySpace(spaceKey);
    setBusyAction(action);
    setError(null);
    setNotice(null);
    try {
      // The row's buttons name a space, so they need no form state: the server enrols the space on
      // an explicit Index and answers with a reason for anything it will not do. Nothing here can
      // fail because an unrelated field on the page is invalid.
      const result = await invoke(action, { spaceKey });
      if (action === 'startIndex') {
        if (result.queued) setWatching((current) => [...new Set([...current, spaceKey])]);
        setNotice(
          result.queued
            ? `Indexing ${spaceKey} started${result.enrolled ? ', and the space was added to the corpus' : ''}. This page refreshes while it runs.`
            : `Not started: ${reasonText(result.reason)}.`,
        );
      } else if (action === 'startAnalysis') {
        if (result.queued) {
          const already = result.skippedQueued > 0 ? ` ${result.skippedQueued} page(s) were already queued.` : '';
          const skipped = result.skippedBudget > 0
            ? ` ${result.skippedBudget} page(s) were left for later because of the daily token budget.`
            : '';
          setNotice(
            `Queued ${result.count} page(s) in ${spaceKey} for analysis. Refresh in a moment to see findings.${already}${skipped}`,
          );
        } else {
          setNotice(`No analysis queued: ${reasonText(result.reason)}.`);
        }
      } else {
        setNotice(result.stopped ? `Stopping ${spaceKey} at the next checkpoint.` : `Not stopped: ${reasonText(result.reason)}.`);
      }
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusySpace(null);
    }
  };

  if (error && !settings) {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="error" title="Could not load settings">
          <Stack space="space.100">
            <Text>{error}</Text>
            <Button appearance="subtle" onClick={load}>
              Retry
            </Button>
          </Stack>
        </SectionMessage>
      </Stack>
    );
  }
  if (!settings) return <Spinner size="medium" />;

  return (
    <Stack space="space.200">
      <Heading as="h2">Docwiz</Heading>
      <Text>
        Pick the spaces Docwiz should read. Nothing is indexed until you press Index, and pressing it
        saves the selection for you.
        Indexing costs no model credits; press Analyze to queue model analysis for pages that are
        not yet analyzed or changed since their last analysis. Analysis is capped by the daily
        budget below.
      </Text>

      {settings.listingError ? (
        <SectionMessage appearance="warning" title="Could not list spaces">
          {settings.listingError} Spaces already configured are shown below and can still be edited.
        </SectionMessage>
      ) : null}

      {settings.listingTruncated ? (
        <SectionMessage appearance="information" title="Partial space list">
          This site has more spaces than the picker reads in one pass. Spaces already configured
          are listed below.
        </SectionMessage>
      ) : null}

      {error ? (
        <SectionMessage appearance="error" title="Something went wrong">
          {error}
        </SectionMessage>
      ) : null}

      {notice ? <SectionMessage appearance="success" title="Done">{notice}</SectionMessage> : null}

      <Heading as="h3">Spaces</Heading>
      {fieldErrors.selected || fieldErrors.excluded ? (
        <ErrorMessage>{[fieldErrors.selected, fieldErrors.excluded].filter(Boolean).join(' ')}</ErrorMessage>
      ) : null}
      {settings.spaces.length === 0 ? (
        <Text>No spaces are visible to the app. Check that it is installed in at least one space.</Text>
      ) : null}

      {/* One line per space. Counts are their own columns rather than a sentence, so the eye can
          run down Indexed or Pending without reading every row. DynamicTable (a client component)
          owns the layout: Box is a host component and does not implement flex. */}
      <DynamicTable
        head={{
          cells: [
            { key: 'space', content: 'Space', width: 13 },
            { key: 'indexed', content: 'Indexed', width: 7 },
            { key: 'stale', content: 'Stale', width: 6 },
            { key: 'pending', content: 'Pending', width: 7 },
            { key: 'trashed', content: 'Trash', width: 6 },
            { key: 'run', content: 'Run', width: 10 },
            { key: 'index', content: 'Index', width: 12 },
            { key: 'excluded', content: 'Excluded', width: 13 },
            { key: 'actions', content: 'Actions', width: 26 },
          ],
        }}
        rows={settings.spaces.map((space) => {
          // `stalled` is computed server-side from the row's age: a crawl killed mid-run leaves
          // state=indexing with no process behind it, and that must not look busy forever.
          const runState = space.state === 'indexing'
            ? (space.stalled ? 'stalled' : 'indexing')
            : space.stopRequested
              ? 'stopping'
              : space.lastRunState;
          const lozenge = runState ? (
            <Lozenge appearance={RUN_APPEARANCE[runState] ?? 'default'}>{runState}</Lozenge>
          ) : null;
          const run = runState === 'stalled' ? (
            <Tooltip content="No progress for 30 minutes: the run was interrupted. Press Index to restart it.">
              {lozenge}
            </Tooltip>
          ) : runState ? (
            lozenge
          ) : (
            <Text color="color.text.subtle">never run</Text>
          );

          return {
            key: space.spaceKey,
            cells: [
              {
                key: 'space',
                content: (
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Text weight="medium">{space.name}</Text>
                    <Text size="small" color="color.text.subtle">
                      {space.spaceKey}
                    </Text>
                    {space.listed ? null : <Lozenge appearance="default">not visible to the app</Lozenge>}
                  </Inline>
                ),
              },
              { key: 'indexed', content: <Text>{space.counts.indexed}</Text> },
              { key: 'stale', content: <Text>{space.counts.stale}</Text> },
              { key: 'pending', content: <Text>{space.counts.pending}</Text> },
              { key: 'trashed', content: <Text>{space.counts.trashed}</Text> },
              {
                key: 'run',
                // The error text would need a second line, so it rides on the lozenge instead.
                content: space.lastError ? <Tooltip content={space.lastError}>{run}</Tooltip> : run,
              },
              {
                key: 'index',
                content: (
                  <Checkbox
                    label={`${space.spaceKey} index`}
                    isChecked={hasSpace(selected, space.spaceKey)}
                    onChange={() => toggle(setSelected, space.spaceKey)}
                  />
                ),
              },
              {
                key: 'excluded',
                content: (
                  <Checkbox
                    label={`${space.spaceKey} exclude`}
                    isChecked={hasSpace(excluded, space.spaceKey)}
                    onChange={() => toggle(setExcluded, space.spaceKey)}
                  />
                ),
              },
              {
                key: 'actions',
                content: (
                  <Inline space="space.050">
                    <Button
                      appearance="primary"
                      spacing="compact"
                      isDisabled={busySpace !== null}
                      onClick={() => control('startIndex', space.spaceKey)}
                    >
                      {busyAction === 'startIndex' && busySpace === space.spaceKey ? 'Starting…' : 'Index'}
                    </Button>
                    <Button
                      appearance="default"
                      spacing="compact"
                      isDisabled={busySpace !== null}
                      onClick={() => control('startAnalysis', space.spaceKey)}
                    >
                      {busyAction === 'startAnalysis' && busySpace === space.spaceKey ? 'Starting…' : 'Analyze'}
                    </Button>
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      isDisabled={busySpace !== null || space.stopRequested}
                      onClick={() => control('stopIndex', space.spaceKey)}
                    >
                      {busyAction === 'stopIndex' && busySpace === space.spaceKey ? 'Stopping…' : 'Stop'}
                    </Button>
                  </Inline>
                ),
              },
            ],
          };
        })}
        isFixedSize
        rowsPerPage={50}
        label="Spaces Docwiz can read"
        caption="Per-space document counts, last run state, index and exclusion switches, and start or stop controls."
      />
      <Heading as="h3">Caps</Heading>
      <Text>
        Empty means the built-in default: confidence {String(settings.defaults?.confidenceFloor)}, {String(settings.defaults?.maxFindings)}{' '}
        findings per page, no daily budget. A budget of 0 stops automatic analysis entirely while
        indexing continues.
      </Text>
      <Text size="small" color="color.text.subtle">
        Used today: {Number(settings.usageToday?.selectedTokens ?? 0).toLocaleString()} tokens in selected spaces
        ({Number(settings.usageToday?.totalTokens ?? 0).toLocaleString()} across all spaces).
        {settings.stored?.dailyTokenBudget == null
          ? ' No daily budget set.'
          : ` Daily budget: ${Number(settings.stored.dailyTokenBudget).toLocaleString()} tokens per space.`}
      </Text>
      {/* UI Kit 2 TextField has no `label` prop and rejects unknown ones, so each caption is a
          Text above the field and the default is the placeholder. */}
      <Inline space="space.200">
        <Stack space="space.050">
          <Text>Confidence floor (0–1)</Text>
          <Textfield
            name="confidenceFloor"
            placeholder={String(settings.defaults?.confidenceFloor ?? '')}
            value={confidenceFloor}
            isInvalid={Boolean(fieldErrors.confidenceFloor)}
            onChange={(event) => {
              clearFieldError('confidenceFloor');
              setConfidenceFloor(event.target.value);
            }}
          />
          {fieldErrors.confidenceFloor ? <ErrorMessage>{fieldErrors.confidenceFloor}</ErrorMessage> : null}
        </Stack>
        <Stack space="space.050">
          <Text>Max findings per page</Text>
          <Textfield
            name="maxFindings"
            placeholder={String(settings.defaults?.maxFindings ?? '')}
            value={maxFindings}
            isInvalid={Boolean(fieldErrors.maxFindings)}
            onChange={(event) => {
              clearFieldError('maxFindings');
              setMaxFindings(event.target.value);
            }}
          />
          {fieldErrors.maxFindings ? <ErrorMessage>{fieldErrors.maxFindings}</ErrorMessage> : null}
        </Stack>
        <Stack space="space.050">
          <Text>Daily token budget per space</Text>
          <Textfield
            name="dailyTokenBudget"
            placeholder="no limit"
            value={dailyTokenBudget}
            isInvalid={Boolean(fieldErrors.dailyTokenBudget)}
            onChange={(event) => {
              clearFieldError('dailyTokenBudget');
              setDailyTokenBudget(event.target.value);
            }}
          />
          {fieldErrors.dailyTokenBudget ? <ErrorMessage>{fieldErrors.dailyTokenBudget}</ErrorMessage> : null}
        </Stack>
      </Inline>

      <Stack space="space.100">
        <Heading as="h3">Jira handoff</Heading>
        <Text>
          When a reviewer clicks Create Jira task on a finding, Docwiz creates one task as that
          reviewer and links it back. Nothing is created automatically, and Docwiz does not copy
          Jira status or assignees back. Set the target project key and issue type; clear the key
          to keep the handoff off.
        </Text>
        <Text size="small" color="color.text.subtle">
          {settings.jira?.configured
            ? `Handoff is on: project ${settings.jira.projectKey}, issue type ${settings.jira.issueType ?? settings.jira.defaultIssueType ?? 'Task'}.`
            : 'Handoff is off. Create Jira task stays disabled on findings until a project key is saved.'}
        </Text>
        <Inline space="space.200">
          <Stack space="space.050">
            <Text>Jira project key</Text>
            <Textfield
              name="jiraProjectKey"
              placeholder="e.g. ENG"
              value={jiraProjectKey}
              isInvalid={Boolean(fieldErrors.jiraProjectKey)}
              onChange={(event) => {
                clearFieldError('jiraProjectKey');
                setJiraEdited((current) => ({ ...current, projectKey: true }));
                setJiraProjectKey(event.target.value);
              }}
            />
            {fieldErrors.jiraProjectKey ? <ErrorMessage>{fieldErrors.jiraProjectKey}</ErrorMessage> : null}
          </Stack>
          <Stack space="space.050">
            <Text>Issue type</Text>
            <Textfield
              name="jiraIssueType"
              placeholder={String(settings.jira?.defaultIssueType ?? 'Task')}
              value={jiraIssueType}
              isInvalid={Boolean(fieldErrors.jiraIssueType)}
              onChange={(event) => {
                clearFieldError('jiraIssueType');
                setJiraEdited((current) => ({ ...current, issueType: true }));
                setJiraIssueType(event.target.value);
              }}
            />
            {fieldErrors.jiraIssueType ? <ErrorMessage>{fieldErrors.jiraIssueType}</ErrorMessage> : null}
          </Stack>
        </Inline>
      </Stack>

      <Inline space="space.100">
        <Button appearance="primary" isDisabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button appearance="subtle" isDisabled={saving} onClick={load}>
          Refresh
        </Button>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <RenderBoundary>
    <App />
  </RenderBoundary>,
);
