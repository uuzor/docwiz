/**
 * Display helpers shared by the macro and the settings screen. Kept in plain JS so the copy
 * and code-to-label maps are deterministic and unit-testable without a Forge runtime.
 */

export const CATEGORY_LABELS = Object.freeze({
  decision: 'Decision',
  requirement: 'Requirement',
  risk: 'Risk',
  deadline: 'Deadline',
  financial: 'Financial',
  action: 'Action item',
  question: 'Question',
});

export const PRIORITY_LABELS = Object.freeze({
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
});

/** Severity reads as colour: removed for critical, and so on down to default. */
export const PRIORITY_APPEARANCE = Object.freeze({
  critical: 'removed',
  high: 'moved',
  medium: 'inprogress',
  low: 'default',
});

export const STATUS_LABELS = Object.freeze({
  inferred: 'Needs review',
  needs_verification: 'Needs review',
  needs_reverification: 'Needs re-verification',
  verified: 'Verified',
  rejected: 'Rejected',
  resolved: 'Resolved',
});

/** Lozenge appearances must be one of the six values UI Kit accepts. */
export const STATUS_APPEARANCE = Object.freeze({
  inferred: 'moved',
  needs_verification: 'moved',
  needs_reverification: 'new',
  verified: 'success',
  rejected: 'removed',
  resolved: 'success',
});

/** Statuses that still need a person to verify, reject or resolve them. */
export const AWAITING_REVIEW_STATUSES = Object.freeze([
  'inferred',
  'needs_verification',
  'needs_reverification',
]);

export function isAwaitingReview(status) {
  return AWAITING_REVIEW_STATUSES.includes(status);
}

/**
 * Sensitivity is read from Confluence page labels, never from the model, so the chip is only ever
 * shown when a label said so. The levels are ordered by how much they restrict the page.
 */
export const SENSITIVITY_LABELS = Object.freeze({
  pii: 'Personal data',
  confidential: 'Confidential',
  legal: 'Legal / privileged',
  draft: 'Draft',
});

export const SENSITIVITY_APPEARANCE = Object.freeze({
  pii: 'removed',
  confidential: 'removed',
  legal: 'moved',
  draft: 'default',
});

/**
 * What the last analysed version did to a finding. The three words are deliberately distinct:
 * "quoted text removed" is a fact about the page, "no longer flagged" is a fact about the model,
 * and neither claims the underlying issue was dealt with.
 */
export const CHANGE_LABELS = Object.freeze({
  added: 'Newly flagged',
  removed: 'Quoted text removed',
  unflagged: 'No longer flagged',
  carried: 'Unchanged',
});

export const CHANGE_APPEARANCE = Object.freeze({
  added: 'new',
  removed: 'removed',
  unflagged: 'moved',
});

/** Human text for the resolver reason codes the screens can receive. */
const REASON_TEXT = Object.freeze({
  already_running: 'a crawl is already running for this space',
  space_excluded: 'this space is excluded, so it will not be crawled',
  not_selected: 'select and save this space before indexing it',
  no_space_key: 'no space was specified',
  no_actor: 'your user identity is missing',
  not_authorized: 'you do not have access to perform that action',
  missing_document_id: 'this page id is missing',
  missing_annotation_id: 'this finding could not be identified',
  not_found: 'this finding is no longer on the page',
  page_unavailable: 'the page text could not be read right now',
  invalid_verdict: 'that verdict is not recognised',
  verdict_failed: 'that verdict could not be saved',
  jira_not_configured: 'no Jira project is configured; add a project key in Docwiz settings first',
  jira_failed: 'Jira did not create the task',
  jira_link_not_saved: 'Jira created the task, but Docwiz could not save the link; check Jira before retrying',
  nothing_to_analyze: 'every indexed page is already analyzed or up to date',
  budget_exceeded: 'the daily token budget has no room for another analysis today',
  already_queued: 'these pages are already queued for analysis',
  unknown: 'an unknown error occurred',
});

/**
 * Whether two space-key lists name the same spaces, ignoring case and order. The settings screen
 * compares the form against what the server last accepted to decide whether a click on Index has
 * to save first.
 */
export function sameSpaceKeys(left = [], right = []) {
  const normalise = (list) =>
    [...new Set((list ?? []).map((key) => String(key).toLowerCase()))].sort();
  const a = normalise(left);
  const b = normalise(right);
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

/** Turns a snake_case reason code into readable copy; never shows raw codes to users. */
export function reasonText(reason) {
  if (!reason) return 'an unknown error occurred';
  const key = String(reason);
  if (REASON_TEXT[key]) return REASON_TEXT[key];
  return key.replace(/_/g, ' ');
}

/** Extracts a readable message from an Error, string or unknown thrown value. */
export function errorMessage(cause) {
  if (!cause) return 'unknown error';
  if (typeof cause === 'string') return cause;
  if (typeof cause?.message === 'string' && cause.message.length > 0) return cause.message;
  return String(cause);
}

export function sensitivityLabel(level) {
  return SENSITIVITY_LABELS[level] ?? null;
}

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] ?? String(category ?? 'Other');
}

export function priorityLabel(priority) {
  return PRIORITY_LABELS[priority] ?? String(priority ?? '');
}

export function statusLabel(status) {
  return STATUS_LABELS[status] ?? String(status ?? '');
}

/** Counts findings per category in taxonomy order, for the macro summary line. */
/** Verdict states in the order the page line reads them; awaiting review is the heading's job. */
const VERIFICATION_ORDER = Object.freeze(['verified', 'needs_reverification', 'rejected', 'resolved']);

/**
 * One line for the page: what has a verdict, split by what the verdict says. Findings still
 * awaiting review are counted by the heading lozenge, so they are left out here — a page nobody
 * has checked returns null rather than "0 verified", which would read as a failure.
 */
export function verificationSummary(annotations = []) {
  const counts = {};
  for (const annotation of annotations) {
    if (!VERIFICATION_ORDER.includes(annotation.status)) continue;
    counts[annotation.status] = (counts[annotation.status] ?? 0) + 1;
  }
  const parts = VERIFICATION_ORDER.filter((status) => counts[status]).map((status) => {
    const count = counts[status];
    if (status === 'needs_reverification') {
      return `${count} ${count === 1 ? 'needs' : 'need'} re-verification`;
    }
    return `${count} ${status}`;
  });
  return parts.length ? parts.join(' · ') : null;
}

export function countByCategory(annotations = []) {
  const counts = {};
  for (const annotation of annotations) {
    if (!CATEGORY_LABELS[annotation.category]) continue;
    counts[annotation.category] = (counts[annotation.category] ?? 0) + 1;
  }
  return Object.keys(CATEGORY_LABELS)
    .filter((category) => counts[category])
    .map((category) => ({ category, label: CATEGORY_LABELS[category], count: counts[category] }));
}
