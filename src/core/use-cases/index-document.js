import { createHash } from 'node:crypto';

import { buildBlocks } from '../blocks.js';
import { extractEntities } from '../entities.js';
import { assertInstant } from '../instant.js';
import { documentLinkId } from '../ids.js';
import { extractPageLinks } from '../links.js';

/**
 * One page into the corpus. Deterministic and free: no model, no network beyond the source read.
 *
 * `writeIndexedVersion` is the half that matters, and it is exported because the analysis path
 * calls it too: analysis has already fetched the body, so refreshing the corpus there costs one
 * write and no request. Without that the corpus would only ever move when a crawl ran, which is
 * exactly the lag that makes a schedule look like the source of freshness when it is not.
 */

/**
 * Writes blocks, links and the version row for a body already in hand, then marks the page indexed.
 * `indexing` is written before the rows and `indexed` after them, so a killed invocation leaves a
 * page the next run re-indexes instead of a page that claims to be indexed with half its blocks.
 */
export async function writeIndexedVersion({ documentId, snapshot, text, documentRepository, corpusRepository, now, existing }) {
  assertInstant(now, 'writeIndexedVersion now');

  const version = Number.isInteger(snapshot?.ref?.version) ? snapshot.ref.version : null;
  if (version === null) throw new TypeError('writeIndexedVersion needs snapshot.ref.version');

  const current = existing === undefined ? await documentRepository.findById(documentId) : existing;

  // A late run for an older version must not move the corpus backwards: blocks are version-scoped,
  // so writing v3 after v5 is harmless in itself, but marking the page `indexed` at v3 would claim
  // the text is current when it is not.
  if (current?.indexState === 'indexed' && Number.isInteger(current.currentVersion) && version < current.currentVersion) {
    return { documentId, version, skipped: true, reason: 'older_version', blocks: 0, links: 0 };
  }

  const contentHash = createHash('sha256').update(text).digest('hex');
  const blocks = buildBlocks(text).map((block) => ({ ...block, entities: extractEntities(block.text) }));
  const links = extractPageLinks(snapshot.bodyStorage).map((link) => ({
    ...link,
    id: documentLinkId({
      documentId,
      versionNumber: version,
      targetDocumentId: link.targetDocumentId,
      targetTitle: link.targetTitle,
    }),
  }));

  await documentRepository.upsert({
    documentId,
    sourceKind: snapshot.ref.sourceKind ?? 'page',
    containerId: current?.containerId ?? null,
    spaceKey: snapshot.ref.spaceKey,
    spaceId: snapshot.ref.spaceId,
    title: snapshot.ref.title ?? '',
    fileName: current?.fileName ?? null,
    mimeType: current?.mimeType ?? null,
    byteSize: current?.byteSize ?? null,
    tokenEstimate: Math.ceil(text.length / 4),
    currentVersion: version,
    analyzedVersion: current?.analyzedVersion ?? null,
    contentHash,
    snapshotRef: current?.snapshotRef ?? null,
    indexState: 'indexing',
    indexedAt: current?.indexedAt ?? null,
    lastAnalyzedAt: current?.lastAnalyzedAt ?? null,
    updatedAt: now,
    // A source that could not read labels reports none, which is different from "the page has no
    // labels". Keeping the stored set in that case avoids erasing a real restriction because of a
    // transient 403.
    labels: Array.isArray(snapshot.labels) ? snapshot.labels : (current?.labels ?? []),
  });

  const written = await corpusRepository.replaceDocumentVersion({ documentId, versionNumber: version, blocks, links });

  // The version history is what makes "who wrote this" answerable for a version we can no longer
  // fetch: Confluence v2 serves the current body only. A version whose author metadata is missing
  // is not recorded rather than recorded with an invented author — attribution is the product.
  if (snapshot.author?.accountId) {
    await corpusRepository.recordVersion({
      documentId,
      versionNumber: version,
      author: snapshot.author,
      authorSource: snapshot.authorSource ?? 'version_history',
      // The version's own creation time is not exposed by the pages API; the page's last-updated
      // instant is the closest honest value and is exact for the version we just read.
      createdAt: snapshot.ref.updatedAt ? new Date(snapshot.ref.updatedAt) : now,
      contentHash,
    });
  }

  await documentRepository.markIndexed(documentId, { version, contentHash, at: now });

  return { documentId, version, skipped: false, blocks: written.blocks, links: written.links };
}

/**
 * Labels for pages indexed before they were collected. One request, no body, no model — and only
 * when the stored value is null, which is what "never read" means. Without this the sensitivity
 * chip would stay dark on the whole existing corpus until somebody happened to edit each page.
 */
async function backfillLabels({ documentId, source, documentRepository, existing }) {
  if (existing.labels !== null || typeof source.fetchLabels !== 'function') return false;

  const labels = await source.fetchLabels(documentId);
  await documentRepository.setLabels(documentId, { labels });
  return true;
}

/**
 * Fetches one page and indexes it. Two skips keep a repeated crawl cheap, and both are safe because
 * `indexed` means the blocks for `current_version` were written:
 * - the page's version is the one already indexed, so its body is never fetched;
 * - the version moved but the text hashes the same (a label or a permission change), so the
 *   marker moves — but the rows are still rewritten under the new version below, because the
 *   hash covers extracted text only: a storage body whose links were retargeted hashes the
 *   same while pointing somewhere else, and blocks are keyed by version, so leaving them
 *   under the old number would strand the current version with no corpus rows of its own.
 */
export async function indexDocument({ ref, source, documentRepository, corpusRepository, now }) {
  if (!ref?.documentId) throw new TypeError('indexDocument needs a document ref');
  assertInstant(now, 'indexDocument now');

  const existing = await documentRepository.findById(ref.documentId);
  if (existing?.indexState === 'indexed' && existing.currentVersion === ref.version) {
    const labelsBackfilled = await backfillLabels({ documentId: ref.documentId, source, documentRepository, existing });
    return {
      documentId: ref.documentId,
      version: ref.version,
      skipped: true,
      reason: 'unchanged',
      blocks: 0,
      links: 0,
      labelsBackfilled,
    };
  }

  const snapshot = await source.fetchDocument(ref.documentId);
  const text = source.extractText(snapshot);

  if (existing?.indexState === 'indexed' && existing.contentHash === createHash('sha256').update(text).digest('hex')) {
    // Same text, new version: rewrite under the new version number (see header). The body
    // was already fetched to learn the hash, so this costs writes only, no extra request.
    // Rows under the old version stay in place as history.
    const written = await writeIndexedVersion({
      documentId: ref.documentId,
      snapshot,
      text,
      documentRepository,
      corpusRepository,
      now,
      existing,
    });
    return { ...written, skipped: true, reason: 'same_content' };
  }

  return writeIndexedVersion({ documentId: ref.documentId, snapshot, text, documentRepository, corpusRepository, now, existing });
}

/**
 * Fetches one document by id and refreshes its corpus rows, with no model call.
 * This is the budget-exhausted path: the daily token budget gates *spending*, and
 * indexing spends nothing, so an edit that arrives while a space is over budget
 * still refreshes blocks/links/version history through the analysis queue with
 * `indexOnly: true` instead of being dropped until the window resets.
 */
export async function fetchAndIndexDocument({ documentId, source, documentRepository, corpusRepository, now }) {
  if (!documentId) throw new TypeError('fetchAndIndexDocument needs a documentId');
  assertInstant(now, 'fetchAndIndexDocument now');

  const snapshot = await source.fetchDocument(documentId);
  const text = source.extractText(snapshot);
  return writeIndexedVersion({ documentId, snapshot, text, documentRepository, corpusRepository, now });
}
