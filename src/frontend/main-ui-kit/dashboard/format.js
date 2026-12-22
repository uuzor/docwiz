/**
 * Text and link formatting for the dashboard tables. Pure functions with no UI Kit or React
 * imports, so they can be tested outside the Forge runtime — which the components cannot be.
 */

export const pageUrl = (siteUrl, spaceKey, documentId) =>
  siteUrl ? `${String(siteUrl).replace(/\/$/, '')}/spaces/${spaceKey}/pages/${documentId}` : null;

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
