import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

import {
  PRIORITY_LABELS,
  STATUS_APPEARANCE,
  categoryLabel,
  errorMessage,
  isAwaitingReview,
  priorityLabel,
  statusLabel,
  verificationSummary,
} from './messages.js';

/** Severity reads as colour: removed for critical, and so on down to default. */
const PRIORITY_APPEARANCE = {
  critical: 'removed',
  high: 'moved',
  medium: 'inprogress',
  low: 'default',
};

/**
 * Popup content for the `confluence:contentBylineItem` module. The byline shows the dynamic
 * title (count + highest priority); clicking it opens this compact findings list for the page.
 * It uses the same `getAnnotations` resolver as the macro, so both surfaces show the same
 * permission-checked view.
 */
const App = () => {
  const context = useProductContext();
  const extension = context?.extension ?? context ?? {};
  const documentId = String(extension?.content?.id ?? '').trim();

  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    if (!documentId) {
      setError('This byline item has no page context.');
      return;
    }
    try {
      const next = await invoke('getAnnotations');
      setView(next);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [documentId]);

  useEffect(() => {
    load();
  }, [load]);

  const requestAnalysis = async () => {
    if (requesting) return;
    setRequesting(true);
    setNotice(null);
    try {
      await invoke('requestAnalysis');
      setNotice('Analysis requested. Refresh in a moment to see findings.');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRequesting(false);
    }
  };

  if (error && !view) {
    return (
      <SectionMessage appearance="error" title="docwiz could not load findings">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (view === null) return <Spinner />;

  if (view.status === 'restricted') {
    return (
      <SectionMessage appearance="warning" title="Findings are restricted">
        <Text>You do not have permission to view docwiz findings on this page.</Text>
      </SectionMessage>
    );
  }

  if (view.status === 'not_analyzed') {
    return (
      <Stack space="space.200">
        <Heading as="h4" size="small">
          docwiz
        </Heading>
        <Text>This page has not been analyzed yet.</Text>
        {notice ? <Text>{notice}</Text> : null}
        <Inline space="space.100">
          <Button appearance="primary" onClick={requestAnalysis} isDisabled={requesting}>
            {requesting ? 'Requesting…' : 'Analyze this page'}
          </Button>
        </Inline>
      </Stack>
    );
  }

  if (view.status === 'empty') {
    return (
      <Stack space="space.200">
        <Heading as="h4" size="small">
          docwiz
        </Heading>
        <EmptyState header="Nothing to flag">
          <Text>Version {view.analyzedVersion} was analyzed and no findings were identified.</Text>
        </EmptyState>
      </Stack>
    );
  }

  const annotations = view.annotations ?? [];
  const counts = view.counts ?? {};
  const top = ['critical', 'high', 'medium', 'low'].find((priority) => Number(counts[priority] ?? 0) > 0) ?? null;
  const needsReview = annotations.filter((annotation) => isAwaitingReview(annotation.status)).length;
  const verdictLine = verificationSummary(annotations);

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Heading as="h4" size="small">
          docwiz — {annotations.length} finding{annotations.length === 1 ? '' : 's'}
        </Heading>
        {top ? (
          <Lozenge appearance={PRIORITY_APPEARANCE[top] ?? 'default'} isBold>
            {priorityLabel(top)} ({counts[top]})
          </Lozenge>
        ) : null}
        {needsReview > 0 ? <Lozenge appearance="moved">Needs review ({needsReview})</Lozenge> : null}
      </Inline>
      {verdictLine ? (
        <Text size="small" color="color.text.subtle">
          {verdictLine}
        </Text>
      ) : null}
      {view.stale ? (
        <SectionMessage appearance="warning" title="This page changed after it was analyzed">
          <Stack space="space.100">
            <Text>
              These findings describe version {view.analyzedVersion}; the page is now at version {view.currentVersion}.
            </Text>
            <Inline space="space.100">
              <Button appearance="primary" spacing="compact" onClick={requestAnalysis} isDisabled={requesting}>
                {requesting ? 'Requesting…' : 'Analyze this page'}
              </Button>
              <Button appearance="subtle" spacing="compact" onClick={load}>
                Refresh
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      ) : null}
      {notice ? <Text>{notice}</Text> : null}
      {annotations.map((annotation) => (
        <Stack key={annotation.id} space="space.050">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={PRIORITY_APPEARANCE[annotation.priority] ?? 'default'}>
              {PRIORITY_LABELS[annotation.priority] ?? annotation.priority}
            </Lozenge>
            <Lozenge appearance="default">{categoryLabel(annotation.category)}</Lozenge>
            <Lozenge appearance={STATUS_APPEARANCE[annotation.status] ?? 'default'}>
              {statusLabel(annotation.status)}
            </Lozenge>
          </Inline>
          <Text size="small">{annotation.quoteExcerpt}</Text>
        </Stack>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
