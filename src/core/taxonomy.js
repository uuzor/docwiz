/**
 * The controlled vocabulary shared by the analyzer, the repositories and the UI.
 * One source of truth: a typo here becomes a test failure, not a row nobody can query.
 */

export const CATEGORIES = Object.freeze([
  'decision',
  'requirement',
  'risk',
  'deadline',
  'financial',
  'action',
  'question',
]);

export const PRIORITIES = Object.freeze(['critical', 'high', 'medium', 'low']);

/** Numeric rank so SQL can sort by severity; `ORDER BY priority` would sort alphabetically. */
export const PRIORITY_RANK = Object.freeze({ critical: 1, high: 2, medium: 3, low: 4 });

export const ANNOTATION_STATUSES = Object.freeze([
  'inferred',
  'needs_verification',
  'needs_reverification',
  'verified',
  'rejected',
  'resolved',
  'superseded',
]);

/** Statuses that still need a person to verify, reject or resolve them. */
export const AWAITING_REVIEW_STATUSES = Object.freeze([
  'inferred',
  'needs_verification',
  'needs_reverification',
]);

/** Statuses a human can move an annotation into. `inferred`, `needs_verification`,
 *  `needs_reverification` and `superseded` are machine states. */
export const VERDICT_STATUSES = Object.freeze(['verified', 'rejected', 'resolved']);

export const ANNOTATION_EVENT_TYPES = Object.freeze([
  'created',
  'verified',
  'rejected',
  'linked',
  'resolved',
  'superseded',
]);

export const ANCHOR_TYPES = Object.freeze(['page-xhtml', 'docx-paragraph', 'pdf-text-offset']);

export const ACTOR_KINDS = Object.freeze(['user', 'system']);

export const MAX_QUOTE_EXCERPT = 280;

export function priorityRank(priority) {
  const rank = PRIORITY_RANK[priority];
  if (!rank) throw new TypeError(`Unknown priority: ${priority}`);
  return rank;
}

export function assertOneOf(value, allowed, label) {
  if (!allowed.includes(value)) {
    throw new TypeError(`Unknown ${label}: ${value} (expected one of ${allowed.join(', ')})`);
  }
  return value;
}
