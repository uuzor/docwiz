import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

import { errorMessage, reasonText } from './messages.js';
import { AttentionTable } from './dashboard/attention-table.jsx';
import { DigestPanel } from './dashboard/digest-panel.jsx';
import { DriftTable } from './dashboard/drift-table.jsx';
import { FindingDetails } from './dashboard/finding-details.jsx';
import { FindingsTable } from './dashboard/findings-table.jsx';
import { Filters } from './dashboard/filters.jsx';
import { EmptyViews, NoSpaces, ScreenError } from './dashboard/states.jsx';
import { SummaryStrip } from './dashboard/summary-strip.jsx';
import { findingsCaption } from './dashboard/findings.js';
import { pageUrl } from './dashboard/format.js';
import { attentionView } from './priority-view.js';

/**
 * The site dashboard (W12): what is in this space, in one screen.
 *
 * This file is the shell — data loading, filter and sort state, the space selector and the modal
 * host. Everything it renders lives in `dashboard/`: the summary strip, the three tables, the
 * terminal states and the Inspect modal. The split is not cosmetic: each table is a pure function
 * of its rows, so a change to one cannot move the others, and the shell stays small enough to read
 * in one pass.
 *
 * Every row, number and coverage statistic here is filtered by the reader's Confluence
 * permissions: the use case resolves readable documents first and aggregates only over them. The
 * only mutations are explicit reviewer actions inside the Inspect modal: a verdict (append-only)
 * and an optional one-way Jira handoff. Indexing is offered here as well, because it costs
 * Confluence requests rather than model credits; the paid Analyze stays on the settings screen.
 */
const App = () => {
  const context = useProductContext();
  const siteUrl = context?.siteUrl ?? null;

  const [spaces, setSpaces] = useState(null);
  const [spaceKey, setSpaceKey] = useState(null);
  const [filters, setFilters] = useState({ priority: null, category: null, status: null });
  const [data, setData] = useState(null);
  const [sort, setSort] = useState('worst');
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [listingError, setListingError] = useState(null);

  const loadSpaces = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke('getSpaces');
      setSpaces(result.spaces);
      setListingError(result.listingError ?? null);
      setSpaceKey((current) => current ?? result.spaces[0]?.spaceKey ?? null);
    } catch (cause) {
      setError(errorMessage(cause));
      setSpaces([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!spaceKey) return null;
    setLoading(true);
    setError(null);
    try {
      const next = await invoke('getDashboard', { spaceKey, ...filters });
      setData(next);
      return next;
    } catch (cause) {
      setError(errorMessage(cause));
      setData(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [spaceKey, filters.priority, filters.category, filters.status]);

  // Indexing is the one work trigger that does not spend model credits, which is why it lives
  // here next to Refresh: a reader who can see the dashboard can re-crawl the space they are
  // looking at. Analyze stays on the settings screen.
  const handleIndex = async () => {
    if (!spaceKey) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await invoke('startIndex', { spaceKey });
      if (result?.queued) {
        setNotice({
          appearance: 'success',
          title: 'Indexing started',
          text: `${spaceKey} is queued. The counts below move as pages are stored; press Refresh in a moment.`,
        });
        await loadDashboard();
      } else {
        setNotice({
          appearance: 'warning',
          title: 'Nothing was queued',
          text: `${reasonText(result?.reason)}.`,
        });
      }
    } catch (cause) {
      setNotice({ appearance: 'error', title: 'Could not start indexing', text: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };

  const handleVerdict = async (finding, status) => {
    const result = await invoke('verifyAnnotation', { annotationId: finding.id, status });
    if (result?.ok) {
      const fresh = await loadDashboard();
      const updated = fresh?.findings?.find((row) => row.id === finding.id);
      setDetail(updated ?? null);
    }
    return result;
  };

  const handleCreateJira = async (finding) => {
    const result = await invoke('createJiraIssue', { annotationId: finding.id, siteUrl });
    if (result?.ok) {
      const fresh = await loadDashboard();
      const updated = fresh?.findings?.find((row) => row.id === finding.id);
      if (updated) {
        setDetail(updated);
      } else if (result.link) {
        // Keep the link visible even if the refresh failed after the issue was created.
        setDetail({
          ...finding,
          linkedIssues: [...(finding.linkedIssues ?? []), { ...result.link, key: result.link.key ?? result.link.targetId }],
        });
      }
    }
    return result;
  };

  useEffect(() => {
    loadSpaces();
  }, [loadSpaces]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const refresh = () => (spaces === null || spaces.length === 0 ? loadSpaces() : loadDashboard());

  if (error && data === null && (spaces === null || spaces.length === 0)) {
    return <ScreenError message={error} />;
  }

  if (spaces === null) return <Spinner />;

  if (spaces.length === 0) {
    return <NoSpaces onCheckAgain={loadSpaces} />;
  }

  const coverage = data?.coverage ?? { live: 0, analyzed: 0, stale: 0, unanalyzed: 0, indexing: 0, trashed: 0 };
  const counts = data?.counts ?? { byPriority: {}, byCategory: {}, byStatus: {}, total: 0 };
  const spaceOptions = spaces.map((space) => ({
    label: `${space.name} (${space.spaceKey})`,
    value: space.spaceKey,
  }));
  const filtersActive = Boolean(filters.priority || filters.category || filters.status);
  const view = attentionView(data?.findings ?? [], { showAll: showAllFindings, filtered: filtersActive });
  const caption = findingsCaption({
    data,
    filtersActive,
    shown: view.shown.length,
    hidden: view.hidden.length,
    total: counts.total,
  });

  return (
    <Stack space="space.300">
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Heading as="h2">Docwiz</Heading>
        <Select
          spacing="compact"
          placeholder="Choose a space"
          options={spaceOptions}
          value={spaceOptions.find((option) => option.value === spaceKey) ?? null}
          onChange={(option) => {
            setSpaceKey(option?.value ?? null);
            setShowAllFindings(false);
            setNotice(null);
          }}
        />
        <Button appearance="default" onClick={refresh} isDisabled={loading}>
          Refresh
        </Button>
        <Button
          appearance="primary"
          onClick={handleIndex}
          isDisabled={!data || !data.selected || data.excluded || busy || loading}
        >
          {busy ? 'Starting…' : 'Index space'}
        </Button>
      </Inline>

      {data && !data.excluded && !data.selected ? (
        <Text size="small" color="color.text.subtle">
          {data.spaceKey} is not in the Docwiz corpus yet, so there is nothing to index. Add it in Docwiz
          settings, then index it from here.
        </Text>
      ) : null}

      {notice ? (
        <SectionMessage appearance={notice.appearance} title={notice.title}>
          <Text>{notice.text}</Text>
        </SectionMessage>
      ) : null}

      {error ? (
        <SectionMessage appearance="error" title="That did not load">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {listingError ? (
        <SectionMessage appearance="warning" title="Could not list every space">
          <Text>{listingError} Spaces already configured are still shown.</Text>
        </SectionMessage>
      ) : null}

      {data?.excluded ? (
        <SectionMessage appearance="information" title="This space is excluded">
          <Text>
            Docwiz will not index {data.spaceKey} while it is on the exclusion list. Remove it in settings to
            include it again.
          </Text>
        </SectionMessage>
      ) : null}

      {loading && data === null ? <Spinner /> : null}

      {data && !data.excluded ? (
        <Stack space="space.200">
          <SummaryStrip counts={counts} coverage={coverage} coveragePartial={data.coveragePartial} />
          <DigestPanel digest={data.digest} spaceKey={data.spaceKey} siteUrl={siteUrl} />
          <Filters
            filters={filters}
            onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
          />
          <EmptyViews
            data={data}
            counts={counts}
            coverage={coverage}
            filtersActive={filtersActive}
            onRefresh={loadDashboard}
            onClearFilters={() => setFilters({ priority: null, category: null, status: null })}
          />
          {data.findings.length > 0 && !filtersActive && (view.hidden.length > 0 || showAllFindings) ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtle">
                {showAllFindings
                  ? `Every priority is listed: ${view.shown.length} findings.`
                  : `${view.hidden.length} medium and low findings are hidden.`}
              </Text>
              <Button
                appearance="link"
                spacing="none"
                onClick={() => setShowAllFindings((current) => !current)}
              >
                {showAllFindings ? 'Show critical and high only' : `Show all ${data.findings.length}`}
              </Button>
            </Inline>
          ) : null}
          {data.findings.length > 0 ? (
            <FindingsTable
              findings={view.shown}
              spaceKey={data.spaceKey}
              siteUrl={siteUrl}
              sort={sort}
              onSortChange={setSort}
              onOpen={setDetail}
              caption={caption}
            />
          ) : null}
          {data.drift?.length > 0 ? (
            <DriftTable rows={data.drift} spaceKey={data.spaceKey} siteUrl={siteUrl} />
          ) : null}
          {data.documents.length > 0 ? (
            <AttentionTable documents={data.documents} spaceKey={data.spaceKey} siteUrl={siteUrl} />
          ) : null}
        </Stack>
      ) : null}

      <ModalTransition>
        {detail ? (
          <FindingDetails
            finding={detail}
            href={pageUrl(siteUrl, detail.spaceKey ?? data?.spaceKey, detail.documentId)}
            siteUrl={siteUrl}
            jira={data?.jira ?? null}
            onClose={() => setDetail(null)}
            onVerdict={handleVerdict}
            onCreateJira={handleCreateJira}
          />
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
