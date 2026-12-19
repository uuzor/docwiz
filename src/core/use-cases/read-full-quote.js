/**
 * The quote behind a finding, untruncated.
 *
 * `annotations.quote_excerpt` is capped at 280 characters so a macro can render a card without
 * carrying a paragraph of page text. The full span is not stored at all — only its offsets — so
 * the text has to be re-read from Confluence and sliced. That is one API call per opened finding,
 * paid on demand when a reader asks "what does it actually say", never on page load.
 *
 * The slice is only trusted when the page has not moved on. If the version differs from the one
 * that was analysed, the offsets may no longer describe the same words, so the caller is told
 * (`pageChanged`) instead of being handed text that looks authoritative but is not.
 */

const MAX_QUOTE_LENGTH = 4000;

const UNREADABLE = {
  missing_document_id: 'this macro is not attached to a page',
  missing_annotation_id: 'this finding could not be identified',
  not_authorized: 'you do not have access to this page',
  not_found: 'this finding is no longer on the page',
  page_unavailable: 'the page text could not be read right now',
};

export const FULL_QUOTE_REASONS = Object.freeze(UNREADABLE);

export async function readFullQuote({
  annotationId,
  documentId,
  annotationRepository,
  source,
  canReadDocument,
  maxLength = MAX_QUOTE_LENGTH,
}) {
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('readFullQuote needs canReadDocument: a read path must be authorised');
  }
  if (!annotationRepository) throw new TypeError('readFullQuote needs an annotationRepository');
  if (!source || typeof source.fetchDocument !== 'function' || typeof source.extractText !== 'function') {
    throw new TypeError('readFullQuote needs a document source');
  }

  const pageId = documentId ? String(documentId).trim() : '';
  if (!pageId) return { ok: false, reason: 'missing_document_id' };
  if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };

  let allowed = false;
  try {
    allowed = Boolean(await canReadDocument(pageId));
  } catch {
    allowed = false;
  }
  if (!allowed) return { ok: false, reason: 'not_authorized' };

  const annotations = await annotationRepository.listByDocument(pageId);
  const annotation = annotations.find((candidate) => candidate.id === annotationId);
  if (!annotation) return { ok: false, reason: 'not_found' };

  let snapshot;
  let text;
  try {
    snapshot = await source.fetchDocument(pageId);
    text = source.extractText(snapshot);
  } catch {
    return { ok: false, reason: 'page_unavailable' };
  }

  const start = Number(annotation.spanStart);
  const end = Number(annotation.spanEnd);
  const spanUsable = Number.isFinite(start) && Number.isFinite(end) && end > start && end <= text.length;
  const full = spanUsable ? text.slice(start, end) : (annotation.quoteExcerpt ?? '');
  const truncated = full.length > maxLength;

  return {
    ok: true,
    quote: truncated ? full.slice(0, maxLength) : full,
    truncated,
    // False means the offsets no longer land inside the text, so the caller is seeing the
    // stored excerpt rather than the span — the UI says so instead of implying a full quote.
    spanFound: spanUsable,
    excerpt: annotation.quoteExcerpt ?? null,
    pageVersion: snapshot?.ref?.version ?? null,
    analyzedVersion: annotation.versionNumber ?? null,
    pageChanged:
      snapshot?.ref?.version != null &&
      annotation.versionNumber != null &&
      Number(snapshot.ref.version) !== Number(annotation.versionNumber),
  };
}
