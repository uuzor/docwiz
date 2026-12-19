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
