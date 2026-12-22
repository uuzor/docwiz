import React, { useEffect, useState } from 'react';
import {
  Button,
  Inline,
  LinkButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

import {
  authorSourceLabel,
  changeSummary,
  editedInVersionLabel,
  jiraIssueUrl,
  nextStepForStatus,
  ownershipSummary,
  sensitivitySummary,
  verdictOptions,
  whyImportant,
} from '../finding-detail.js';
import {
  CATEGORY_LABELS,
  PRIORITY_APPEARANCE,
  PRIORITY_LABELS,
  STATUS_APPEARANCE,
  STATUS_LABELS,
  errorMessage,
  reasonText,
  statusLabel,
} from '../messages.js';
import { dateLabel, day, moneyLabel, percent, urgencyLabel } from './format.js';

/**
 * One finding, answering the questions a reviewer asks in order: what it is, why it matters, what
 * to do, who is behind it, where it came from, and what has changed since. Every line is either a
 * stored fact or a sentence the model wrote about the quote — and each says which it is, because
 * the difference is the product.
 */
const VERDICT_LABELS = {
  verified: 'Verify',
  rejected: 'Reject',
  resolved: 'Mark resolved',
};

export const FindingDetails = ({ finding, href, siteUrl, jira, onClose, onVerdict, onCreateJira }) => {
  const [quoteView, setQuoteView] = useState(null);
  const [verdictBusy, setVerdictBusy] = useState(null);
  const [verdictError, setVerdictError] = useState(null);
  const [verdictNotice, setVerdictNotice] = useState(null);
  const [jiraBusy, setJiraBusy] = useState(false);
  const [jiraError, setJiraError] = useState(null);
  const [jiraNotice, setJiraNotice] = useState(null);

  // The stored excerpt is capped at 280 characters; fetch the real span on demand, exactly like
  // the macro's full-quote modal, and fall back to the excerpt if the page cannot be read.
  useEffect(() => {
    let cancelled = false;
    setQuoteView({ state: 'loading' });
    invoke('getFullQuote', { documentId: finding.documentId, annotationId: finding.id })
      .then((result) => {
        if (cancelled) return;
        if (!result?.ok) throw new Error(reasonText(result?.reason));
        setQuoteView({
          state: 'ok',
          quote: result.quote,
          pageChanged: Boolean(result.pageChanged),
          spanFound: result.spanFound !== false,
        });
      })
      .catch((cause) => {
        if (!cancelled) setQuoteView({ state: 'error', message: errorMessage(cause) });
      });
    return () => {
      cancelled = true;
    };
  }, [finding.id, finding.documentId]);

  const analyzedVersion = finding.analyzedVersion ?? finding.versionNumber;
  const currentVersion = finding.pageCurrentVersion ?? finding.currentVersion ?? null;
  const stale =
    Boolean(finding.pageChanged) ||
    (Number.isInteger(currentVersion) && Number.isInteger(analyzedVersion) && currentVersion > analyzedVersion);

  const recordVerdict = async (status) => {
    if (verdictBusy) return;
    setVerdictBusy(status);
    setVerdictError(null);
    setVerdictNotice(null);
    try {
      const result = await onVerdict(finding, status);
      if (!result?.ok) throw new Error(reasonText(result?.reason));
      setVerdictNotice(`${statusLabel(status)} recorded at ${new Date().toISOString().slice(0, 10)}.`);
    } catch (cause) {
      setVerdictError(errorMessage(cause));
    } finally {
      setVerdictBusy(null);
    }
  };

  const createJiraTask = async () => {
    if (jiraBusy) return;
    setJiraBusy(true);
    setJiraError(null);
    setJiraNotice(null);
    try {
      const result = await onCreateJira(finding);
      if (!result?.ok) throw new Error(reasonText(result?.reason));
      setJiraNotice(
        result.existing
          ? `This finding is already linked to ${result.link?.key}.`
          : `Created ${result.link?.key} in Jira and linked it to this finding.`,
      );
    } catch (cause) {
      setJiraError(errorMessage(cause));
    } finally {
      setJiraBusy(false);
    }
  };

  const linkedIssues = Array.isArray(finding.linkedIssues) ? finding.linkedIssues : [];

  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader>
        <ModalTitle>Finding on {finding.documentTitle ?? 'an untitled page'}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={PRIORITY_APPEARANCE[finding.priority] ?? 'default'} isBold>
              {PRIORITY_LABELS[finding.priority] ?? finding.priority}
            </Lozenge>
            <Lozenge appearance="default">{CATEGORY_LABELS[finding.category] ?? finding.category}</Lozenge>
            <Lozenge appearance={STATUS_APPEARANCE[finding.status] ?? 'default'}>
              {STATUS_LABELS[finding.status] ?? finding.status}
            </Lozenge>
            <Text size="small" color="color.text.subtle">
              {percent(finding.confidence)} model estimate
            </Text>
          </Inline>

          <Stack space="space.050">
            <Text weight="medium">What is important — the exact words</Text>
            {quoteView?.state === 'ok' ? (
              <Text>{quoteView.quote}</Text>
            ) : (
              <Text>{finding.quoteExcerpt}</Text>
            )}
            {quoteView?.state === 'loading' ? (
              <Inline space="space.100" alignBlock="center">
                <Spinner size="small" />
                <Text size="small" color="color.text.subtle">
                  Reading the full quote from the page…
                </Text>
              </Inline>
            ) : null}
            {quoteView?.state === 'error' ? (
              <Text size="small" color="color.text.subtle">
                Could not read the full quote ({quoteView.message}); showing the stored excerpt.
              </Text>
            ) : null}
            {quoteView?.state === 'ok' && quoteView.pageChanged ? (
              <Text size="small" color="color.text.subtle">
                The page was edited after this finding was written; the full quote may describe a
                different version than the stored offset.
              </Text>
            ) : null}
            {quoteView?.state === 'ok' && !quoteView.spanFound ? (
              <Text size="small" color="color.text.subtle">
                Showing the stored excerpt: the finding&apos;s offset no longer lines up with the
                current text.
              </Text>
            ) : null}
          </Stack>

          {moneyLabel(finding.exposure?.money) || dueLabel(finding.exposure?.due) ? (
            <Stack space="space.050">
              <Text weight="medium">What it costs and when</Text>
              <Inline space="space.100" alignBlock="center" shouldWrap>
                {moneyLabel(finding.exposure?.money) ? (
                  <Text weight="medium">{moneyLabel(finding.exposure.money)}</Text>
                ) : null}
                {urgencyLabel(finding.exposure?.due) ? (
                  <Text
                    weight="medium"
                    color={urgencyLabel(finding.exposure?.due).overdue ? 'color.text.danger' : undefined}
                  >
                    {urgencyLabel(finding.exposure?.due).text}
                  </Text>
                ) : null}
              </Inline>
              {finding.exposure?.due?.notice ? (
                <Text size="small" color="color.text.subtle">
                  {`The quote asks for ${finding.exposure.due.notice.days} days' notice before ${dateLabel(
                    finding.exposure.due.iso,
                  )}. Missing that date renews it.`}
                </Text>
              ) : null}
              <Text size="small" color="color.text.subtle">
                Read from the quote itself, not from the model&apos;s reading of it.
              </Text>
            </Stack>
          ) : null}

          <Stack space="space.050">
            <Text weight="medium">Why it matters</Text>
            <Text>{finding.reason ?? whyImportant(finding)}</Text>
            {finding.reason ? (
              <Text size="small" color="color.text.subtle">
                Model explanation of the quote, not a human verdict.
              </Text>
            ) : null}
          </Stack>

          <Stack space="space.050">
            <Text weight="medium">Who is responsible</Text>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtle">
                Edited by
              </Text>
              {finding.authorAccountId ? (
                <User accountId={finding.authorAccountId} />
              ) : (
                <Text size="small">not recorded in page history</Text>
              )}
              {editedInVersionLabel(finding.versionNumber) ? (
                <Text size="small" color="color.text.subtle">
                  {editedInVersionLabel(finding.versionNumber)}
                </Text>
              ) : null}
            </Inline>
            <Text size="small" color="color.text.subtle">
              {`Source: ${authorSourceLabel(finding.authorSource)}`}
            </Text>
            {finding.verifierAccountId ? (
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Text size="small" color="color.text.subtle">
                  {statusLabel(finding.status)} by
                </Text>
                <User accountId={finding.verifierAccountId} />
                {finding.verifiedAt ? (
                  <Text size="small" color="color.text.subtle">
                    {day(finding.verifiedAt)}
                  </Text>
                ) : null}
              </Inline>
            ) : (
              <Text size="small" color="color.text.subtle">
                {finding.status === 'needs_reverification'
                  ? 'Verified on an earlier version; no one has re-confirmed this version yet.'
                  : 'No one has confirmed it yet.'}
              </Text>
            )}
            <Text size="small" color="color.text.subtle">
              {ownershipSummary(finding)}
            </Text>
          </Stack>

          <Stack space="space.050">
            <Text weight="medium">What changed</Text>
            <Text size="small">
              {changeSummary({ ...finding, analyzedVersion, currentVersion, pageChanged: stale })}
            </Text>
            <Text size="small" color="color.text.subtle">
              Found {day(finding.createdAt)}
              {finding.documentUpdatedAt ? ` · page last indexed ${day(finding.documentUpdatedAt)}` : ''}.
            </Text>
          </Stack>

          <Stack space="space.050">
            <Text weight="medium">Where it came from</Text>
            <Text size="small">
              {finding.documentTitle ?? 'Untitled page'} · space {finding.spaceKey ?? 'unknown'} · page
              version {analyzedVersion ?? '—'}, characters {finding.spanStart ?? '—'}–{finding.spanEnd ?? '—'}.
            </Text>
            <Text size="small" color="color.text.subtle">
              Author source: {authorSourceLabel(finding.authorSource)}. Finding id: {finding.id}.
            </Text>
            {href ? (
              <LinkButton href={href} appearance="link" spacing="none">
                Open the page
              </LinkButton>
            ) : null}
          </Stack>

          <Stack space="space.050">
            <Text weight="medium">How urgent or sensitive it is</Text>
            <Text size="small">
              Urgency: {PRIORITY_LABELS[finding.priority] ?? finding.priority} priority · status{' '}
              {STATUS_LABELS[finding.status] ?? finding.status}.
            </Text>
            <Text size="small" color="color.text.subtle">
              {sensitivitySummary(finding)}
            </Text>
          </Stack>

          <Stack space="space.050">
            <Text weight="medium">What needs to happen next</Text>
            <Text size="small">{nextStepForStatus(finding.status)}</Text>
            {finding.nextStep ? (
              <Text size="small" color="color.text.subtle">
                Suggested action from the text: {finding.nextStep}
              </Text>
            ) : null}
            {verdictError ? (
              <SectionMessage appearance="error" title="Verdict not saved">
                <Text>{verdictError}</Text>
              </SectionMessage>
            ) : null}
            {verdictNotice ? <Text size="small">{verdictNotice}</Text> : null}
            <Inline space="space.100" shouldWrap>
              {verdictOptions(finding.status).map((status) => (
                <Button
                  key={status}
                  appearance={status === 'verified' ? 'primary' : 'default'}
                  spacing="compact"
                  isDisabled={verdictBusy !== null}
                  onClick={() => recordVerdict(status)}
                >
                  {verdictBusy === status ? 'Saving…' : VERDICT_LABELS[status]}
                </Button>
              ))}
            </Inline>
          </Stack>

          <Stack space="space.050">
            <Text weight="medium">Jira task</Text>
            {linkedIssues.length > 0 ? (
              <Stack space="space.050">
                {linkedIssues.map((issue) => {
                  const issueHref = jiraIssueUrl(siteUrl, issue.key ?? issue.targetId);
                  return (
                    <Inline key={issue.id ?? issue.key} space="space.100" alignBlock="center" shouldWrap>
                      <Text size="small">Linked issue</Text>
                      {issueHref ? (
                        <LinkButton href={issueHref} appearance="link" spacing="none">
                          {issue.key ?? issue.targetId}
                        </LinkButton>
                      ) : (
                        <Text weight="medium">{issue.key ?? issue.targetId}</Text>
                      )}
                    </Inline>
                  );
                })}
                <Text size="small" color="color.text.subtle">
                  Jira owns the task&apos;s assignee, status and workflow; Docwiz only records the
                  link back to the finding. Nothing is synced from Jira.
                </Text>
              </Stack>
            ) : (
              <Text size="small">
                No Jira task is linked. Creating one is an explicit handoff: the task carries the
                quote, why it matters, the suggested next step and a link to this page.
              </Text>
            )}
            {jira?.configured && linkedIssues.length === 0 ? (
              <Text size="small" color="color.text.subtle">
                Target: project {jira.projectKey}, issue type {jira.issueType}. Created as you, so
                Jira applies your permissions.
              </Text>
            ) : null}
            {!jira?.configured && linkedIssues.length === 0 ? (
              <Text size="small" color="color.text.subtle">
                Jira handoff is not configured yet. Add a project key in Docwiz settings.
              </Text>
            ) : null}
            {jiraError ? (
              <SectionMessage appearance="error" title="Jira task not created">
                <Text>{jiraError}</Text>
              </SectionMessage>
            ) : null}
            {jiraNotice ? <Text size="small">{jiraNotice}</Text> : null}
            {linkedIssues.length === 0 ? (
              <Inline space="space.100">
                <Button
                  appearance="default"
                  spacing="compact"
                  isDisabled={jiraBusy || !jira?.configured}
                  onClick={createJiraTask}
                >
                  {jiraBusy ? 'Creating Jira task…' : 'Create Jira task'}
                </Button>
              </Inline>
            ) : null}
          </Stack>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
};
