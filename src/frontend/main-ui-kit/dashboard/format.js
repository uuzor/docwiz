/**
 * Text and link formatting for the dashboard tables. Pure functions with no UI Kit or React
 * imports, so they can be tested outside the Forge runtime — which the components cannot be.
 */

import { confluencePageUrl } from '../../../core/page-url.js';

export const pageUrl = (siteUrl, spaceKey, documentId) => confluencePageUrl(siteUrl, spaceKey, documentId);

export const percent = (confidence) =>
  typeof confidence === 'number' && Number.isFinite(confidence) ? `${Math.round(confidence * 100)}%` : '—';

export const day = (value) => (value ? String(value).slice(0, 10) : '—');

/** Table cells stay one line; the modal carries the whole sentence. */
export const short = (text, max = 90) =>
  typeof text === 'string' && text.length > max ? `${text.slice(0, max - 1)}…` : (text ?? '');

/** The amount as the filing wrote it: "$2.7 billion", not a reformatted number. */
export const moneyLabel = (money) => (money?.text ? money.text : null);

/**
 * "Q4 2025 · overdue 351 days" / "15 Jan 2027 · 24 days left". The countdown says why the row is
 * urgent; a past date that is not a deadline says only how long ago it was.
 */
export const dueLabel = (due) => {
  if (!due?.text) return null;
  if (typeof due.daysLeft !== 'number') return due.text;
  if (due.daysLeft === 0) return `${due.text} · today`;
  if (due.daysLeft > 0) return `${due.text} · ${due.daysLeft} days left`;
  const ago = Math.abs(due.daysLeft);
  return due.overdue ? `${due.text} · overdue ${ago} days` : `${due.text} · ${ago} days ago`;
};

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-15" reads as "15 Jan 2027": a date a reader can compare to a calendar. */
export const dateLabel = (iso) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return match ? `${Number(match[3])} ${MONTH_SHORT[Number(match[2]) - 1]} ${match[1]}` : null;
};

const countdown = (daysLeft) => {
  if (typeof daysLeft !== 'number') return null;
  if (daysLeft === 0) return 'today';
  return daysLeft > 0 ? `${daysLeft} days left` : `${Math.abs(daysLeft)} days ago`;
};

/**
 * The line a reader acts on. When the quote states a notice period, the deadline that matters is
 * the last day notice works — not the renewal date, which is already too late. Contracts are lost
 * in that gap.
 */
export const urgencyLabel = (due) => {
  if (!due) return null;
  if (due.notice) {
    return {
      text: `notice by ${dateLabel(due.notice.iso)} · ${countdown(due.notice.daysLeft)}`,
      overdue: Boolean(due.notice.overdue),
    };
  }
  const text = dueLabel(due);
  return text ? { text, overdue: Boolean(due.overdue) } : null;
};
