/**
 * Page-to-page references, read from the storage body rather than the extracted text. A link in
 * Confluence storage is a `<ri:page>` element carrying the target title and, on newer pages, its
 * id; plain text keeps no trace of it, so this is the only place the reference exists.
 *
 * Offsets are not recorded: HTML offsets do not map onto the extracted text, and a wrong span is
 * worse than no span. The link says "this page refers to that page", which is what W10 needs.
 */

const PAGE_LINK = /<ri:page\b[^>]*?\bri:content-title\s*=\s*("([^"]*)"|'([^']*)')[^>]*>/gi;
const PAGE_ID = /\bri:content-id\s*=\s*("([^"]*)"|'([^']*)')/i;

/** @returns {Array<{targetTitle: string|null, targetDocumentId: string|null, relation: 'references', resolved: boolean}>} */
export function extractPageLinks(bodyStorage) {
  if (typeof bodyStorage !== 'string') return [];

  const links = new Map();
  for (const match of bodyStorage.matchAll(PAGE_LINK)) {
    const element = match[0];
    const title = decodeEntities(match[2] ?? match[3] ?? '').trim() || null;
    const id = PAGE_ID.exec(element);
    const documentId = (id?.[2] ?? id?.[3] ?? '').trim() || null;

    if (!title && !documentId) continue;

    // Keyed by title when there is one: the same target is often linked twice, once by title and
    // once with an id, and collapsing them is what makes the id available to both.
    const key = title ? `title:${title.toLowerCase()}` : `id:${documentId}`;
    const existing = links.get(key);
    if (existing) {
      existing.targetTitle = existing.targetTitle ?? title;
      existing.targetDocumentId = existing.targetDocumentId ?? documentId;
      existing.resolved = Boolean(existing.targetDocumentId);
      continue;
    }

    links.set(key, {
      targetTitle: title,
      targetDocumentId: documentId,
      relation: 'references',
      resolved: Boolean(documentId),
    });
  }

  return [...links.values()].sort(
    (left, right) =>
      String(left.targetTitle ?? '').localeCompare(String(right.targetTitle ?? '')) ||
      String(left.targetDocumentId ?? '').localeCompare(String(right.targetDocumentId ?? '')),
  );
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
