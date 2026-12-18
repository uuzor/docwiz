import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/** Severity reads as colour: removed for critical, and so on down to default. */
const PRIORITY_APPEARANCE = {
  critical: 'removed',
  high: 'moved',
  medium: 'inprogress',
  low: 'default',
};

const App = () => {
  const [view, setView] = useState(null);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState(null);
  // The finding a verdict click is currently saving, and the last verdict failure. Kept
  // separate from `error` so a failed click does not blank the whole list of findings.
  const [busyVerdictId, setBusyVerdictId] = useState(null);
  const [verdictError, setVerdictError] = useState(null);

  const load = () =>
    invoke('getAnnotations')
      .then(setView)
      .catch((cause) => setError(String(cause)));

  useEffect(() => {
    load();
  }, []);

  // Saves one human verdict, then reloads from SQL so the macro shows exactly what was
  // persisted — including the verifier recorded in annotation_events — rather than
  // optimistically flipping local state the server might have rejected.
  const saveVerdict = async (annotation, status) => {
    if (busyVerdictId) return;
    setBusyVerdictId(annotation.id);
    setVerdictError(null);
    try {
      const result = await invoke('verifyAnnotation', { annotationId: annotation.id, status });
      if (!result?.ok) throw new Error(result?.reason ?? 'unknown');
      await load();
    } catch (cause) {
      setVerdictError(`Could not save "${status}" for this finding: ${cause?.message ?? String(cause)}`);
    } finally {
      setBusyVerdictId(null);
    }
  };

  const requestAnalysis = async () => {
    try {
      await invoke('requestAnalysis');
      setRequested(true);
    } catch (cause) {
      setError(String(cause));
    }
  };

  if (error) {
    return (
      <SectionMessage appearance="error" title="docwiz could not load annotations">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (view === null) {
    return <Spinner />;
  }

  const analyzePrompt = requested ? (
    <Text>Analysis requested. This page updates when the job finishes.</Text>
  ) : (
    <Button appearance="primary" onClick={requestAnalysis}>
      Analyze this page
    </Button>
  );

  const staleNotice = view.stale ? (
    <SectionMessage appearance="warning" title="This page changed after it was analyzed">
      <Text>
        These findings describe version {view.analyzedVersion}; the page is now at version {view.currentVersion}.
        Analysis runs automatically a few minutes after an edit.
      </Text>
      {analyzePrompt}
    </SectionMessage>
  ) : null;

  if (view.status === 'not_analyzed') {
    return (
      <Stack space="space.200">
        <Heading level="h3">docwiz</Heading>
        <Text>This page has not been analyzed yet, so there is nothing to show.</Text>
        {analyzePrompt}
      </Stack>
    );
  }

  if (view.status === 'empty') {
    return (
      <Stack space="space.200">
        <Heading level="h3">docwiz</Heading>
        {staleNotice}
        <EmptyState header="Nothing to flag">
          <Text>Version {view.analyzedVersion} was analyzed and no decisions, risks or deadlines were found.</Text>
        </EmptyState>
        {view.stale ? null : analyzePrompt}
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      <Heading level="h3">docwiz — {view.annotations.length} findings</Heading>
      {staleNotice}
      {verdictError ? (
        <SectionMessage appearance="error" title="Verdict not saved">
          <Text>{verdictError}</Text>
        </SectionMessage>
      ) : null}
      <Text>
        From version {view.analyzedVersion}. Authorship comes from the page history, never from the model.
      </Text>
      {view.annotations.map((annotation) => (
        <Box key={annotation.id} padding="space.100">
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance={PRIORITY_APPEARANCE[annotation.priority] ?? 'default'}>
                {annotation.priority}
              </Lozenge>
              <Text>{annotation.category}</Text>
              {annotation.status === 'needs_verification' ? <Text>needs review</Text> : null}
            </Inline>
            <Text>{annotation.quoteExcerpt}</Text>
            {annotation.authorAccountId ? (
              <User accountId={annotation.authorAccountId} />
            ) : (
              <Text>Author not recorded in page history</Text>
            )}
            {/* The human behind the status, distinct from the author above: a finding the
                machine flagged and a person confirmed are two different facts. */}
            {annotation.verdict?.actorAccountId ? (
              <Inline space="space.100" alignBlock="center">
                <Text>{annotation.status} by</Text>
                <User accountId={annotation.verdict.actorAccountId} />
                {annotation.verdict.at ? <Text>{annotation.verdict.at.slice(0, 10)}</Text> : null}
              </Inline>
            ) : null}
            {/* Verify/reject are the correction path. The button for the verdict already
                recorded is hidden, so re-clicking cannot mint duplicate audit events;
                resolved findings are done and offer no verdict buttons in this slice. */}
            {annotation.status !== 'resolved' ? (
              <Inline space="space.100">
                {annotation.status !== 'verified' ? (
                  <Button
                    appearance="primary"
                    onClick={() => saveVerdict(annotation, 'verified')}
                    isDisabled={busyVerdictId === annotation.id}
                  >
                    Verify
                  </Button>
                ) : null}
                {annotation.status !== 'rejected' ? (
                  <Button
                    appearance="default"
                    onClick={() => saveVerdict(annotation, 'rejected')}
                    isDisabled={busyVerdictId === annotation.id}
                  >
                    Reject
                  </Button>
                ) : null}
              </Inline>
            ) : null}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
