import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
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

import { matchingFindings } from './context-search.js';
import {
  PRIORITY_LABELS,
  STATUS_APPEARANCE,
  categoryLabel,
  errorMessage,
  reasonText,
  statusLabel,
} from './messages.js';

const PRIORITY_APPEARANCE = {
  critical: 'removed',
  high: 'moved',
  medium: 'inprogress',
  low: 'default',
};

const MAX_MATCHES = 5;

/**
 * The `confluence:contextMenu` dialog: when a reader selects text, show docwiz findings on this
 * page whose quoted passage overlaps that selection. Matching is lexical and runs over the
 * permission-checked getAnnotations view, so no new backend or search index is needed.
 */
const App = () => {
  const context = useProductContext();
  const extension = context?.extension ?? context ?? {};
  const selectedText = String(extension?.selectedText ?? '');
  const documentId = String(extension?.content?.id ?? '').trim();

  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    if (!documentId) {
      setError('This menu entry has no page context.');
      return null;
    }
    try {
      const next = await invoke('getAnnotations');
      setView(next);
      setError(null);
      return next;
    } catch (cause) {
      setError(errorMessage(cause));
      return null;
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
      const result = await invoke('requestAnalysis');
      setNotice(
        result?.queued
          ? 'Analysis requested. Refresh in a moment to see findings.'
          : `Not started: ${reasonText(result?.reason)}.`,
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRequesting(false);
    }
  };

  const matches = view?.status === 'ok' ? matchingFindings(view.annotations ?? [], selectedText) : [];

  return (
    <Stack space="space.200">
      <Heading as="h4" size="small">
        docwiz
      </Heading>
      <Text size="small" color="color.text.subtle">
        {selectedText ? `Selected: “${selectedText.replace(/\s+/g, ' ').trim().slice(0, 140)}${selectedText.length > 140 ? '…' : ''}”` : 'No text was selected.'}
      </Text>

      {error ? (
        <SectionMessage appearance="error" title="docwiz could not check this selection">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {view === null && !error ? <Spinner size="small" /> : null}

      {view?.status === 'restricted' ? (
        <SectionMessage appearance="warning" title="Findings are restricted">
          <Text>You do not have permission to view docwiz findings on this page.</Text>
        </SectionMessage>
      ) : null}

      {view?.status === 'not_analyzed' ? (
        <Stack space="space.100">
          <Text>This page has not been analyzed yet.</Text>
          <Inline space="space.100">
            <Button appearance="primary" spacing="compact" onClick={requestAnalysis} isDisabled={requesting}>
              {requesting ? 'Requesting…' : 'Analyze this page'}
            </Button>
          </Inline>
        </Stack>
      ) : null}

      {view && (view.status === 'ok' || view.status === 'empty') ? (
        <Stack space="space.100">
          {matches.length > 0 ? (
            <Text weight="medium">
              {matches.length} finding{matches.length === 1 ? '' : 's'} mention this selection
            </Text>
          ) : (
            <Text>No findings mention this selection.</Text>
          )}
          {matches.slice(0, MAX_MATCHES).map((annotation) => (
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
          {matches.length > MAX_MATCHES ? (
            <Text size="small" color="color.text.subtle">
              Showing the first {MAX_MATCHES} of {matches.length}. Open the macro for the full list.
            </Text>
          ) : null}
          {matches.length === 0 ? (
            <Inline space="space.100">
              <Button appearance="primary" spacing="compact" onClick={requestAnalysis} isDisabled={requesting}>
                {requesting ? 'Requesting…' : 'Analyze this page'}
              </Button>
              <Button appearance="subtle" spacing="compact" onClick={load}>
                Refresh
              </Button>
            </Inline>
          ) : null}
        </Stack>
      ) : null}

      {notice ? <Text size="small">{notice}</Text> : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
