import { categoryLabel, priorityLabel, sensitivityLabel, statusLabel } from './messages.js';

/**
 * The explanatory copy behind the dashboard's Inspect view. Each helper maps a stored field to
 * plain language and never invents a fact the record does not contain: missing owner/sensitivity
 * data is stated as not captured rather than guessed.
 */

export const CATEGORY_MEANING = Object.freeze({
  decision: 'a choice that constrains later work',
  requirement: 'an obligation or rule someone must follow',
  risk: 'a potential negative outcome or delivery threat',
  deadline: 'a date or time-sensitive obligation',
  financial: 'money, budget, cost or financial exposure',
  action: 'something a person needs to do',
  question: 'an unresolved question the document does not answer',
});

export function whyImportant(finding = {}) {
  const meaning = CATEGORY_MEANING[finding.category] ?? 'content a reviewer should evaluate';
  const confidence =
    typeof finding.confidence === 'number' && Number.isFinite(finding.confidence)
      ? `${Math.round(finding.confidence * 100)}% model confidence`
      : 'no confidence score';
  return `Flagged as ${categoryLabel(finding.category)} (${meaning}) at ${priorityLabel(
    finding.priority,
  ).toLowerCase()} priority with ${confidence}. It stays a lead until a person verifies or rejects it.`;
}

export function nextStepForStatus(status) {
  switch (status) {
    case 'verified':
      return 'Confirmed. Act on it in the page, then mark the finding resolved.';
    case 'rejected':
      return 'Dismissed. No action is needed unless the page is re-analyzed and the finding returns.';
    case 'resolved':
      return 'Resolved. Nothing further is needed.';
    case 'needs_reverification':
      return 'The page changed since this finding was verified. Re-check the quote and verify, reject or resolve it again.';
    case 'inferred':
    case 'needs_verification':
    default:
      return 'A reviewer needs to verify or reject this finding before anyone acts on it.';
  }
}

/**
 * What happened to this finding when its page was last analysed. Null when the analysis had
 * nothing to compare against (first run, or a re-run at the same version), because "unknown" and
 * "unchanged" are different answers and only one of them is true.
 */
export function driftSummary(finding = {}) {
  switch (finding.changeKind) {
    case 'added':
      return 'The analysis flagged it for the first time in this version.';
    case 'carried':
      return 'It was already flagged in the previous version and the text has not changed.';
    case 'removed':
      return 'The sentence it quoted is no longer on the page. That does not mean the issue was fixed, only that the text moved on.';
    case 'unflagged':
      return 'The sentence is still on the page, but this analysis did not flag it again. Treat it as withdrawn by the model, not resolved.';
    default:
      return null;
  }
}

export function changeSummary(finding = {}) {
  const analyzed = finding.analyzedVersion;
  const current = finding.currentVersion;
  const analyzedNote = Number.isInteger(analyzed)
    ? `Finding recorded against page version ${analyzed}.`
    : 'The analyzed page version is not recorded.';
  const drift = driftSummary(finding);
  const withDrift = (sentence) => (drift ? `${sentence} ${drift}` : sentence);

  if (finding.pageChanged || (Number.isInteger(analyzed) && Number.isInteger(current) && current > analyzed)) {
    return withDrift(
      `${analyzedNote} The page is now at version ${current}: it changed after analysis, so re-check the quote before relying on it.`,
    );
  }
  if (Number.isInteger(analyzed) && Number.isInteger(current)) {
    return withDrift(`${analyzedNote} The page is still at version ${current}, unchanged since analysis.`);
  }
  if (Number.isInteger(current)) return withDrift(`${analyzedNote} The page is at version ${current}.`);
  return withDrift(analyzedNote);
}

export function sensitivitySummary(finding = {}) {
  const level = finding.sensitivity?.level ?? null;
  const label = finding.sensitivity?.label ?? null;

  if (level) {
    // Naming the label is the point: a reader can open the page, see the label, and check the claim.
    return label
      ? `Sensitivity: ${sensitivityLabel(level) ?? level}, from the page label "${label}".`
      : `Sensitivity: ${sensitivityLabel(level) ?? level}.`;
  }

  return 'Sensitivity is not classified: this page carries none of the recognised labels (confidential, pii, legal, draft). Review before sharing outside the team.';
}

/**
 * The version the "Edited by" line refers to. Without it a reader on v12 reads the name as the
 * author of the sentence; the record only says who saved the version it was read from.
 */
export function editedInVersionLabel(versionNumber) {
  return Number.isInteger(versionNumber) && versionNumber > 0 ? `· v${versionNumber}` : null;
}

export function authorSourceLabel(source) {
  switch (source) {
    case 'version_history':
      return 'Page version history (last editor of this version)';
    case 'docx_tracked_changes':
      return 'Tracked changes inside the document';
    case 'uploader_only':
      return 'Attachment uploader metadata (not necessarily the drafter)';
    default:
      return source ? String(source) : 'Not recorded';
  }
}

/**
 * Who is accountable, said out loud. Docwiz has no owner field: it records who edited the page
 * version and who reviewed the finding, both from real metadata. A reader who sees two names and
 * no owner will assume one of them owns it, so the absence has to be stated rather than implied.
 */
export function ownershipSummary(finding = {}) {
  const hasAuthor = Boolean(finding.authorAccountId);
  const hasVerifier = Boolean(finding.verifierAccountId);

  if (hasAuthor && hasVerifier) {
    return 'No owner is assigned. The editor and the reviewer above are both from real metadata; Docwiz does not guess an owner from the wording of the page.';
  }
  if (hasAuthor) {
    return 'No owner is assigned. The editor above comes from page version history; Docwiz does not guess an owner from the wording of the page.';
  }
  if (hasVerifier) {
    return 'No owner is assigned, and no editor is recorded for this page version. The reviewer above is from the review log.';
  }
  return 'No owner is assigned, and the record names neither an editor nor a reviewer yet.';
}

/** Verdicts a reviewer can still choose for a finding in this status. */
export function verdictOptions(status) {
  return ['verified', 'rejected', 'resolved'].filter((option) => option !== status);
}

export function statusExplanation(status) {
  return `${statusLabel(status)}: ${nextStepForStatus(status)}`;
}

/**
 * Jira's browser URL for an issue on the same Atlassian site. Confluence's product context
 * carries `siteUrl` (often ending in /wiki); Jira issues live at the origin's `/browse/KEY`.
 */
export function jiraIssueUrl(siteUrl, issueKey) {
  if (!siteUrl || !issueKey) return null;
  try {
    const url = new URL(String(siteUrl));
    return `${url.origin}/browse/${encodeURIComponent(String(issueKey))}`;
  } catch {
    return null;
  }
}
