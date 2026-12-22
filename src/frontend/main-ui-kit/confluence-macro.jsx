import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Checkbox,
  EmptyState,
  Heading,
  Inline,
  LinkButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

import { editedInVersionLabel, jiraIssueUrl, ownershipSummary } from './finding-detail.js';
import {
  CATEGORY_LABELS,
  PRIORITY_APPEARANCE,
  PRIORITY_LABELS,
  SENSITIVITY_APPEARANCE,
  STATUS_APPEARANCE,
  categoryLabel,
  countByCategory,
  errorMessage,
  isAwaitingReview,
  priorityLabel,
  reasonText,
  sensitivityLabel,
  statusLabel,
  verificationSummary,
} from './messages.js';
import { attentionView } from './priority-view.js';
import { cardStyle } from './styles.js';

const ALL = 'all';
const PRIORITY_ORDER = ['critical', 'high', 'medium', 'low'];

/** A comparable snapshot of a rendered view, used to notice when a requested analysis landed. */
const viewFingerprint = (next) =>
  next
    ? [
        next.status,
        next.analyzedVersion,
        next.currentVersion,
        next.stale,
        (next.annotations ?? []).map((annotation) => `${annotation.id}:${annotation.status}`).join(','),
      ].join('|')
    : '';

const App = () => {
  const context = useProductContext();
  const siteUrl = context?.siteUrl ?? null;
  const [view, setView] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [analyzeError, setAnalyzeError] = useState(null);
  const [requested, setRequested] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [verdictError, setVerdictError] = useState(null);
  const [jiraError, setJiraError] = useState(null);
  const [jiraNotice, setJiraNotice] = useState(null);
  const [jiraBusy, setJiraBusy] = useState(null);
  const [busyVerdict, setBusyVerdict] = useState(null);
  const [categoryFilter, setCategoryFilter] = useState(ALL);
  const [priorityFilter, setPriorityFilter] = useState(ALL);
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false);
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [openDetails, setOpenDetails] = useState(null);
  const [quoteView, setQuoteView] = useState(null);
  const quoteRequest = useRef(null);
  const pollBaseline = useRef('');

  const load = useCallback(async () => {
    try {
      const next = await invoke('getAnnotations');
      setView(next);
      setLoadError(null);
      return next;
    } catch (cause) {
      setLoadError(errorMessage(cause));
      return null;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // After asking for analysis, refresh gently until the analysed version catches up with the
  // page (or the page goes from not_analyzed to analyzed). Bounded so a failed job does not
  // poll forever; the user can still press Refresh.
  useEffect(() => {
    if (!requested) return undefined;

    let cancelled = false;
    let ticks = 0;
    const timer = setInterval(async () => {
      if (cancelled) return;
      ticks += 1;
      const next = await load();
      if (cancelled) return;
      // Stop when the rendered view actually changed (new version, findings, stale flag or
      // status), not merely because the page was already analyzed — re-analysis of an empty
      // page starts and ends at status `empty`, so only a change proves the job landed.
      if (next && viewFingerprint(next) !== pollBaseline.current) {
        setRequested(false);
      } else if (ticks >= 30) {
        setRequested(false);
      }
    }, 4000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [requested, load]);

  // Saves one human verdict, then reloads from SQL so the macro shows exactly what was
  // persisted — including the verifier recorded in annotation_events — rather than
  // optimistically flipping local state the server might have rejected.
  const saveVerdict = async (annotation, status) => {
    if (busyVerdict) return;
    setBusyVerdict({ id: annotation.id, status });
    setVerdictError(null);
    try {
      const result = await invoke('verifyAnnotation', { annotationId: annotation.id, status });
      if (!result?.ok) throw new Error(reasonText(result?.reason));
      await load();
    } catch (cause) {
      setVerdictError(`Could not save “${statusLabel(status)}” for this finding: ${errorMessage(cause)}`);
    } finally {
      setBusyVerdict(null);
    }
  };

  const createJira = async (annotation) => {
    if (jiraBusy) return;
    setJiraBusy(annotation.id);
    setJiraError(null);
    setJiraNotice(null);
    try {
      const result = await invoke('createJiraIssue', { annotationId: annotation.id, siteUrl });
      if (!result?.ok) throw new Error(reasonText(result?.reason));
      setJiraNotice(
        result.existing
          ? `Already linked to ${result.link?.key}.`
          : `Created ${result.link?.key} in Jira and linked it to this finding.`,
      );
      await load();
    } catch (cause) {
      setJiraError(errorMessage(cause));
    } finally {
      setJiraBusy(null);
    }
  };

  const requestAnalysis = async () => {
    if (requesting) return;
    setRequesting(true);
    setAnalyzeError(null);
    pollBaseline.current = viewFingerprint(view);
    try {
      await invoke('requestAnalysis');
      setRequested(true);
      await load();
    } catch (cause) {
      setAnalyzeError(errorMessage(cause));
    } finally {
      setRequesting(false);
    }
  };

  // Opening a card fetches the untruncated span from Confluence. The token guards against a
  // slow response for a card the reader already closed landing on the next one they opened.
  const openFinding = (annotation) => {
    setOpenDetails(annotation);
    setQuoteView({ state: 'loading' });
    quoteRequest.current = annotation.id;

    invoke('getFullQuote', { annotationId: annotation.id })
      .then((result) => {
        if (quoteRequest.current !== annotation.id) return;
        if (!result?.ok) throw new Error(reasonText(result?.reason));
        setQuoteView({
          state: 'ok',
          quote: result.quote,
          spanFound: result.spanFound !== false,
          pageChanged: Boolean(result.pageChanged),
        });
      })
      .catch((cause) => {
        if (quoteRequest.current !== annotation.id) return;
        setQuoteView({ state: 'error', message: errorMessage(cause) });
      });
  };

  const closeFinding = () => {
    quoteRequest.current = null;
    setOpenDetails(null);
    setQuoteView(null);
  };

  const analyzeControls = (
    <Stack space="space.100">
      {requested ? (
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" />
          <Text>Analysis requested. This page will refresh when the job finishes.</Text>
        </Inline>
      ) : (
        <Button appearance="primary" onClick={requestAnalysis} isDisabled={requesting}>
          {requesting ? 'Requesting analysis…' : 'Analyze this page'}
        </Button>
      )}
      {analyzeError ? (
        <SectionMessage appearance="error" title="Could not request analysis">
          <Text>{analyzeError}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );

  if (loadError && !view) {
    return (
      <Stack space="space.200">
        <Heading as="h3" size="medium">
          docwiz
        </Heading>
        <SectionMessage appearance="error" title="docwiz could not load annotations">
          <Stack space="space.100">
            <Text>{loadError}</Text>
            <Button appearance="subtle" onClick={load}>
              Retry
            </Button>
          </Stack>
        </SectionMessage>
      </Stack>
    );
  }

  if (view === null) {
    return <Spinner />;
  }

  const staleNotice = view.stale ? (
    <SectionMessage appearance="warning" title="This page changed after it was analyzed">
      <Stack space="space.100">
        <Text>
          These findings describe version {view.analyzedVersion}; the page is now at version {view.currentVersion}.
          A re-analysis normally runs automatically after an edit when automatic analysis is available;
          you can request one for this page now.
        </Text>
        {analyzeControls}
      </Stack>
    </SectionMessage>
  ) : null;

  const loadErrorNotice = loadError ? (
    <SectionMessage appearance="error" title="Could not refresh findings">
      <Stack space="space.100">
        <Text>{loadError}</Text>
        <Button appearance="subtle" onClick={load}>
          Retry
        </Button>
      </Stack>
    </SectionMessage>
  ) : null;

  if (view.status === 'restricted') {
    return (
      <Stack space="space.200">
        <Heading as="h3" size="medium">
          docwiz
        </Heading>
        <SectionMessage appearance="warning" title="Findings are restricted">
          <Text>You do not have permission to view docwiz findings on this page.</Text>
        </SectionMessage>
      </Stack>
    );
  }

  if (view.status === 'not_analyzed') {
    return (
      <Stack space="space.200">
        <Heading as="h3" size="medium">
          docwiz
        </Heading>
        {loadErrorNotice}
        <Text>This page has not been analyzed yet, so there is nothing to show.</Text>
        {analyzeControls}
      </Stack>
    );
  }

  if (view.status === 'empty') {
    return (
      <Stack space="space.200">
        <Heading as="h3" size="medium">
          docwiz
        </Heading>
        {staleNotice}
        {loadErrorNotice}
        <EmptyState header="Nothing to flag">
          <Text>Version {view.analyzedVersion} was analyzed and no findings were identified.</Text>
        </EmptyState>
        {view.stale ? null : analyzeControls}
      </Stack>
    );
  }

  const annotations = view.annotations ?? [];
  const priorityCounts = view.counts ?? {};
  const highestPriority = PRIORITY_ORDER.find((priority) => Number(priorityCounts[priority] ?? 0) > 0) ?? null;
  const needsReviewCount = annotations.filter((annotation) => isAwaitingReview(annotation.status)).length;
  const summaries = countByCategory(annotations);
  const verdictLine = verificationSummary(annotations);
  const categoryOrder = Object.keys(CATEGORY_LABELS);
  const categories = [...new Set(annotations.map((annotation) => annotation.category))].sort(
    (left, right) => categoryOrder.indexOf(left) - categoryOrder.indexOf(right),
  );
  const priorities = [...new Set(annotations.map((annotation) => annotation.priority))].sort(
    (left, right) => PRIORITY_ORDER.indexOf(left) - PRIORITY_ORDER.indexOf(right),
  );

  const visibleAnnotations = annotations.filter(
    (annotation) =>
      (categoryFilter === ALL || annotation.category === categoryFilter) &&
      (priorityFilter === ALL || annotation.priority === priorityFilter) &&
      (!needsReviewOnly || isAwaitingReview(annotation.status)),
  );

  const filtersActive = categoryFilter !== ALL || priorityFilter !== ALL || needsReviewOnly;
  const clearFilters = () => {
    setCategoryFilter(ALL);
    setPriorityFilter(ALL);
    setNeedsReviewOnly(false);
    setShowAllFindings(false);
  };

  // Critical and high first, the rest counted: the same rule as the dashboard, from the same
  // module, so the two surfaces cannot disagree about what "worth reading" means.
  const signal = attentionView(visibleAnnotations, {
    showAll: showAllFindings,
    filtered: filtersActive,
  });

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Heading as="h3" size="medium">
          docwiz — {annotations.length} findings
        </Heading>
        {highestPriority ? (
          <Lozenge appearance={PRIORITY_APPEARANCE[highestPriority] ?? 'default'} isBold>
            {priorityLabel(highestPriority)} ({priorityCounts[highestPriority]})
          </Lozenge>
        ) : null}
        {needsReviewCount > 0 ? (
          <Lozenge appearance="moved">Needs review ({needsReviewCount})</Lozenge>
        ) : null}
        {/* From a page label, never from the model: the chip appears only when a person labelled
            the page, and the Inspect view names which label. */}
        {view.sensitivity ? (
          <Lozenge appearance={SENSITIVITY_APPEARANCE[view.sensitivity.level] ?? 'default'}>
            {sensitivityLabel(view.sensitivity.level)}
          </Lozenge>
        ) : null}
        <Button appearance="subtle" onClick={load}>
          Refresh
        </Button>
      </Inline>
      {staleNotice}
      {loadErrorNotice}
      {verdictError ? (
        <SectionMessage appearance="error" title="Verdict not saved">
          <Text>{verdictError}</Text>
        </SectionMessage>
      ) : null}
      {jiraError ? (
        <SectionMessage appearance="error" title="Jira task not created">
          <Text>{jiraError}</Text>
        </SectionMessage>
      ) : null}
      {jiraNotice ? (
        <SectionMessage appearance="success" title="Done">
          <Text>{jiraNotice}</Text>
        </SectionMessage>
      ) : null}
      <Text>
        From version {view.analyzedVersion}. Authorship comes from the page history, never from the model.
      </Text>
      {summaries.length > 0 ? (
        <Text size="small" color="color.text.subtle">
          {summaries.map((entry) => `${entry.count} ${entry.label.toLowerCase()}${entry.count === 1 ? '' : 's'}`).join(' · ')}
        </Text>
      ) : null}
      {/* Counted from the verdicts themselves, never a score: the page's review state in one line. */}
      {verdictLine ? (
        <Text size="small" color="color.text.subtle">
          {verdictLine}
        </Text>
      ) : null}

      {/* Filter chips are plain UI Kit Buttons: compact, keyboard reachable, and they need no
          extra component API beyond the ones already validated by the prop tests. */}
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">
            Type
          </Text>
          <Button
            appearance={categoryFilter === ALL ? 'primary' : 'subtle'}
            spacing="compact"
            onClick={() => setCategoryFilter(ALL)}
          >
            All
          </Button>
          {categories.map((category) => (
            <Button
              key={category}
              appearance={categoryFilter === category ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setCategoryFilter(category)}
            >
              {CATEGORY_LABELS[category] ?? category} ({annotations.filter((a) => a.category === category).length})
            </Button>
          ))}
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">
            Priority
          </Text>
          <Button
            appearance={priorityFilter === ALL ? 'primary' : 'subtle'}
            spacing="compact"
            onClick={() => setPriorityFilter(ALL)}
          >
            All
          </Button>
          {priorities.map((priority) => (
            <Button
              key={priority}
              appearance={priorityFilter === priority ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setPriorityFilter(priority)}
            >
              {PRIORITY_LABELS[priority] ?? priority} ({annotations.filter((a) => a.priority === priority).length})
            </Button>
          ))}
          <Checkbox
            label={`Needs review only (${needsReviewCount})`}
            isChecked={needsReviewOnly}
            onChange={() => setNeedsReviewOnly((current) => !current)}
          />
        </Inline>
      </Stack>

      {!filtersActive && visibleAnnotations.length > 0 && (signal.hidden.length > 0 || showAllFindings) ? (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">
            {showAllFindings
              ? `Every priority is listed: ${signal.shown.length} findings.`
              : `${signal.hidden.length} medium and low findings are hidden.`}
          </Text>
          <Button
            appearance="link"
            spacing="none"
            onClick={() => setShowAllFindings((current) => !current)}
          >
            {showAllFindings ? 'Show critical and high only' : `Show all ${visibleAnnotations.length}`}
          </Button>
        </Inline>
      ) : null}

      {visibleAnnotations.length === 0 ? (
        <EmptyState header="No findings match these filters">
          <Stack space="space.100">
            <Text>Try a different type or priority, or clear the filters.</Text>
            <Button appearance="subtle" onClick={clearFilters}>
              Clear filters
            </Button>
          </Stack>
        </EmptyState>
      ) : null}

      {signal.shown.map((annotation) => {
        const busyHere = busyVerdict?.id === annotation.id;
        const statusTag = (
          <Lozenge appearance={STATUS_APPEARANCE[annotation.status] ?? 'default'}>
            {statusLabel(annotation.status)}
          </Lozenge>
        );

        return (
          <Box key={annotation.id} xcss={cardStyle} padding="space.150">
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance={PRIORITY_APPEARANCE[annotation.priority] ?? 'default'}>
                  {priorityLabel(annotation.priority)}
                </Lozenge>
                <Lozenge appearance="default">{categoryLabel(annotation.category)}</Lozenge>
                {/* Only "added" is worth a badge on the page: a reader scanning a page wants to
                    know what the last analysis newly found, not that the rest is unchanged. */}
                {annotation.changeKind === 'added' ? <Lozenge appearance="new">New</Lozenge> : null}
                {statusTag}
                {annotation.confidence === null || annotation.confidence === undefined ? null : (
                  <Text size="small" color="color.text.subtle">
                    {Math.round(Number(annotation.confidence) * 100)}% confidence
                  </Text>
                )}
              </Inline>
              <Text>{annotation.quoteExcerpt}</Text>
              {/* The model's explanation and its suggested action, each on its own line and
                  labelled as such: a reader can compare them against the quote above, and knows
                  which sentence came from the page and which came from the model. */}
              {annotation.reason ? (
                <Inline space="space.100" alignBlock="start" shouldWrap>
                  <Text size="small" weight="medium">
                    Why it matters
                  </Text>
                  <Text size="small">{annotation.reason}</Text>
                </Inline>
              ) : null}
              {annotation.nextStep ? (
                <Inline space="space.100" alignBlock="start" shouldWrap>
                  <Text size="small" weight="medium">
                    Next
                  </Text>
                  <Text size="small">{annotation.nextStep}</Text>
                </Inline>
              ) : null}
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Text size="small" color="color.text.subtle">
                  Edited by
                </Text>
                {annotation.authorAccountId ? (
                  <User accountId={annotation.authorAccountId} />
                ) : (
                  <Text size="small">not recorded in page history</Text>
                )}
                {editedInVersionLabel(annotation.versionNumber) ? (
                  <Text size="small" color="color.text.subtle">
                    {editedInVersionLabel(annotation.versionNumber)}
                  </Text>
                ) : null}
              </Inline>
              {/* The human behind the status, distinct from the author above: a finding the
                  machine flagged and a person confirmed are two different facts. */}
              {annotation.verdict?.actorAccountId ? (
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text size="small" color="color.text.subtle">
                    {statusLabel(annotation.status)} by
                  </Text>
                  <User accountId={annotation.verdict.actorAccountId} />
                  {annotation.verdict.at ? (
                    <Text size="small" color="color.text.subtle">
                      {annotation.verdict.at.slice(0, 10)}
                    </Text>
                  ) : null}
                </Inline>
              ) : null}
              <Inline space="space.100" alignBlock="center" shouldWrap>
                {annotation.status === 'resolved' ? null : (
                  <>
                    {annotation.status !== 'verified' ? (
                      <Button
                        appearance="primary"
                        spacing="compact"
                        onClick={() => saveVerdict(annotation, 'verified')}
                        isDisabled={busyVerdict !== null}
                      >
                        {busyHere && busyVerdict?.status === 'verified' ? 'Saving…' : 'Verify'}
                      </Button>
                    ) : null}
                    {annotation.status !== 'rejected' ? (
                      <Button
                        appearance="default"
                        spacing="compact"
                        onClick={() => saveVerdict(annotation, 'rejected')}
                        isDisabled={busyVerdict !== null}
                      >
                        {busyHere && busyVerdict?.status === 'rejected' ? 'Saving…' : 'Reject'}
                      </Button>
                    ) : null}
                    {annotation.status === 'verified' || annotation.status === 'needs_reverification' ? (
                      <Button
                        appearance="subtle"
                        spacing="compact"
                        onClick={() => saveVerdict(annotation, 'resolved')}
                        isDisabled={busyVerdict !== null}
                      >
                        {busyHere && busyVerdict?.status === 'resolved' ? 'Saving…' : 'Mark resolved'}
                      </Button>
                    ) : null}
                  </>
                )}
                <Button appearance="subtle" spacing="compact" onClick={() => openFinding(annotation)}>
                  Full quote
                </Button>
                {annotation.status === 'verified' || annotation.status === 'needs_reverification' ? (
                  (annotation.linkedIssues ?? []).length > 0 ? (
                    (annotation.linkedIssues ?? []).map((issue) => {
                      const issueHref = jiraIssueUrl(siteUrl, issue.key);
                      return issueHref ? (
                        <LinkButton key={issue.id ?? issue.key} href={issueHref} appearance="link" spacing="none">
                          Jira {issue.key}
                        </LinkButton>
                      ) : (
                        <Text key={issue.id ?? issue.key} size="small">
                          Jira {issue.key}
                        </Text>
                      );
                    })
                  ) : (
                    <Button
                      appearance="default"
                      spacing="compact"
                      onClick={() => createJira(annotation)}
                      isDisabled={jiraBusy !== null || !view.jira?.configured}
                    >
                      {jiraBusy === annotation.id ? 'Creating Jira task…' : 'Create Jira task'}
                    </Button>
                  )
                ) : null}
              </Inline>
            </Stack>
          </Box>
        );
      })}

      {filtersActive && visibleAnnotations.length > 0 ? (
        <Inline space="space.100">
          <Button appearance="subtle" onClick={clearFilters}>
            Clear filters
          </Button>
        </Inline>
      ) : null}

      <ModalTransition>
        {openDetails ? (
          <Modal onClose={closeFinding} width="small" label="Finding details">
            <ModalHeader>
              <ModalTitle>Finding details</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance={PRIORITY_APPEARANCE[openDetails.priority] ?? 'default'}>
                    {priorityLabel(openDetails.priority)}
                  </Lozenge>
                  <Lozenge appearance="default">{categoryLabel(openDetails.category)}</Lozenge>
                  <Lozenge appearance={STATUS_APPEARANCE[openDetails.status] ?? 'default'}>
                    {statusLabel(openDetails.status)}
                  </Lozenge>
                  {openDetails.confidence === null || openDetails.confidence === undefined ? null : (
                    <Text size="small" color="color.text.subtle">
                      {Math.round(Number(openDetails.confidence) * 100)}% confidence
                    </Text>
                  )}
                </Inline>
                {quoteView?.state === 'loading' ? (
                  <Inline space="space.100" alignBlock="center">
                    <Spinner size="small" />
                    <Text size="small" color="color.text.subtle">
                      Reading the page…
                    </Text>
                  </Inline>
                ) : null}
                {quoteView?.state === 'ok' ? (
                  <Stack space="space.100">
                    <Text>{quoteView.quote}</Text>
                    {quoteView.pageChanged ? (
                      <Text size="small" color="color.text.subtle">
                        The page was edited after it was analyzed, so this text may not match the
                        version the finding came from.
                      </Text>
                    ) : null}
                    {quoteView.spanFound ? null : (
                      <Text size="small" color="color.text.subtle">
                        Showing the stored excerpt: the finding&apos;s position no longer lines up
                        with the current text.
                      </Text>
                    )}
                  </Stack>
                ) : null}
                {quoteView?.state === 'error' ? (
                  <Stack space="space.100">
                    <SectionMessage appearance="warning" title="Could not read the full quote">
                      <Text>{quoteView.message}</Text>
                    </SectionMessage>
                    <Text>{openDetails.quoteExcerpt}</Text>
                  </Stack>
                ) : null}
                {openDetails.reason || openDetails.nextStep ? (
                  <Stack space="space.050">
                    <Text size="small" color="color.text.subtle">
                      Written by the model about the quote above, not copied from the page.
                    </Text>
                    {openDetails.reason ? (
                      <Inline space="space.100" alignBlock="start" shouldWrap>
                        <Text size="small" weight="medium">
                          Why it matters
                        </Text>
                        <Text size="small">{openDetails.reason}</Text>
                      </Inline>
                    ) : null}
                    {openDetails.nextStep ? (
                      <Inline space="space.100" alignBlock="start" shouldWrap>
                        <Text size="small" weight="medium">
                          Next
                        </Text>
                        <Text size="small">{openDetails.nextStep}</Text>
                      </Inline>
                    ) : null}
                  </Stack>
                ) : null}
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text size="small" color="color.text.subtle">
                    Edited by
                  </Text>
                  {openDetails.authorAccountId ? (
                    <User accountId={openDetails.authorAccountId} />
                  ) : (
                    <Text size="small">not recorded in page history</Text>
                  )}
                  {editedInVersionLabel(openDetails.versionNumber) ? (
                    <Text size="small" color="color.text.subtle">
                      {editedInVersionLabel(openDetails.versionNumber)}
                    </Text>
                  ) : null}
                </Inline>
                {openDetails.verdict?.actorAccountId ? (
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Text size="small" color="color.text.subtle">
                      {statusLabel(openDetails.status)} by
                    </Text>
                    <User accountId={openDetails.verdict.actorAccountId} />
                    {openDetails.verdict.at ? (
                      <Text size="small" color="color.text.subtle">
                        {openDetails.verdict.at.slice(0, 10)}
                      </Text>
                    ) : null}
                  </Inline>
                ) : null}
                <Text size="small" color="color.text.subtle">
                  {ownershipSummary({
                    ...openDetails,
                    verifierAccountId: openDetails.verdict?.actorAccountId ?? null,
                  })}
                </Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={closeFinding}>
                Close
              </Button>
            </ModalFooter>
          </Modal>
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
