import { CATEGORY_LABELS, PRIORITY_LABELS, STATUS_LABELS } from '../messages.js';

/** Severity order, worst first: what the server returns and what the table sorts by. */
export const PRIORITY_ORDER = ['critical', 'high', 'medium', 'low'];

export const SORTS = Object.freeze([
  { key: 'worst', label: 'Worst first' },
  { key: 'newest', label: 'Newest' },
  { key: 'page', label: 'Page' },
  { key: 'soonest', label: 'Soonest first' },
]);

const rank = (priority) => {
  const index = PRIORITY_ORDER.indexOf(priority);
  return index === -1 ? PRIORITY_ORDER.length : index;
};

const byDate = (left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? ''));

/**
 * Client-side ordering, because Forge's DynamicTable exposes `sortKey`/`sortOrder` but no
 * `onSort`: a sortable header has nowhere to write its state. The default is the server's
 * severity order, which is the order that matters; the other two are for scanning.
 */
export function sortFindings(findings, sort) {
  if (sort === 'newest') return [...findings].sort(byDate);
  if (sort === 'soonest') {
    // Overdue first, then the nearest deadline. A finding with no date in its quote sorts last
    // rather than pretending to be urgent.
    // Notice first: the last day to cancel is the deadline that gets missed.
    const days = (finding) => {
      const due = finding.exposure?.due;
      const left = due?.notice?.daysLeft ?? due?.daysLeft;
      return typeof left === 'number' ? left : null;
    };
    return [...findings].sort((left, right) => {
      const a = days(left);
      const b = days(right);
      if (a === null && b === null) return rank(left.priority) - rank(right.priority);
      if (a === null) return 1;
      if (b === null) return -1;
      return a - b || rank(left.priority) - rank(right.priority);
    });
  }
  if (sort === 'page') {
    return [...findings].sort(
      (left, right) =>
        String(left.documentTitle ?? '').localeCompare(String(right.documentTitle ?? '')) ||
        rank(left.priority) - rank(right.priority) ||
        byDate(left, right),
    );
  }
  return findings;
}

const options = (labels) => Object.entries(labels).map(([value, label]) => ({ label, value }));

export const PRIORITY_OPTIONS = options(PRIORITY_LABELS);
export const CATEGORY_OPTIONS = options(CATEGORY_LABELS);

/** `inferred` and `superseded` are internal states, not something a reader filters for. */
export const STATUS_OPTIONS = Object.keys(STATUS_LABELS)
  .filter((status) => status !== 'inferred' && status !== 'superseded')
  .map((value) => ({ label: STATUS_LABELS[value], value }));

/**
 * The line under the table. It answers "why am I seeing fewer rows than the heading says", and it
 * must survive a null payload: the first render after the space list resolves has no dashboard
 * data yet, and dereferencing it there used to throw before anything was drawn.
 */
export function findingsCaption({ data, filtersActive = false, shown = 0, hidden = 0, total = 0 }) {
  if (!data) return '';
  if (filtersActive) {
    return `Showing ${shown} matching findings out of ${total} recorded in ${data.spaceKey}.`;
  }
  if (hidden > 0) {
    return `Showing ${shown} critical and high findings. ${hidden} medium and low are counted but not listed.`;
  }
  return `Showing ${shown} of ${total}${data.findingsTruncated ? ' — filter to narrow the list' : ''}.`;
}
