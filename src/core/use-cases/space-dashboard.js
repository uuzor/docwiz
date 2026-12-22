import {
  EXCLUDED_SPACES_KEY,
  INDEX_SPACES_KEY,
  isSpaceExcluded,
  parseExcludedSpaces,
  parseIndexedSpaces,
} from '../corpus.js';
import { readExposure } from '../exposure.js';
import { searchFindings } from './search-findings.js';

/** Rows the dashboard table asks for. The repository caps candidates at MAX_SEARCH_LIMIT anyway. */
export const DASHBOARD_FINDING_LIMIT = 50;
/** Documents in the "needs the most attention" list. */
export const DASHBOARD_DOCUMENT_LIMIT = 10;
/** Rows in the "what changed" list: the last round of edits, not the whole history. */
export const DASHBOARD_DRIFT_LIMIT = 20;
/**
 * Documents whose permissions are checked for the space-wide coverage strip. This is bounded
 * because each check can be a Confluence request; a larger space is marked `coveragePartial`
 * instead of claiming the sample is the whole space.
 */
export const DASHBOARD_DOCUMENT_SCAN_LIMIT = 500;

/** How many permission checks may be in flight at once while the dashboard filters a space. */
export const READ_CHECK_CONCURRENCY = 8;

const zeroCoverage = () => ({ live: 0, analyzed: 0, stale: 0, unanalyzed: 0, indexing: 0, trashed: 0 });
const zeroCounts = () => ({ byPriority: {}, byCategory: {}, byStatus: {}, total: 0 });

/**
 * The space dashboard read model: coverage, totals, the worst documents, and the findings table.
 *
 * Permissions shape every aggregate, not just the visible rows. The unfiltered SQL counts would
 * reveal that findings or pages exist on restricted content, so the use case first resolves which
 * documents in the space this reader may open, then computes coverage and asks the repository to
 * aggregate only over those document ids. An empty readable set therefore yields zeros, never a
 * fallback to the unrestricted total.
 *
 * The findings table reuses `searchFindings`, which pages through candidates and re-checks each
 * document's permission itself; the rollup, totals and drift query are narrowed to the same
 * readable document set.
 *
 * An excluded space answers with an empty dashboard and `excluded: true` rather than an error:
 * exclusion is a normal state, and the screen says so in words.
 */
export async function spaceDashboard({
  spaceKey,
  category = null,
  priority = null,
  status = null,
  documentRepository,
  annotationRepository,
  configRepository,
  canReadDocument,
  now = new Date(),
}) {
  const key = spaceKey ? String(spaceKey).trim() : '';
  if (!key) throw new TypeError('spaceDashboard needs a spaceKey');
  if (!documentRepository) throw new TypeError('spaceDashboard needs a documentRepository');
  if (!annotationRepository) throw new TypeError('spaceDashboard needs an annotationRepository');
  if (!configRepository) throw new TypeError('spaceDashboard needs a configRepository');
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('spaceDashboard needs canReadDocument: a read path must be authorised');
  }

  const excluded = parseExcludedSpaces(await configRepository.get(EXCLUDED_SPACES_KEY));
  // Whether the space is in the corpus, so the dashboard can offer to index it without asking the
  // settings screen first. Raw membership: exclusion is reported separately and wins in the UI.
  const selected = parseIndexedSpaces(await configRepository.get(INDEX_SPACES_KEY)).some(
    (candidate) => candidate.toLowerCase() === key.toLowerCase(),
  );
  if (isSpaceExcluded(key, excluded)) {
    return { ...emptyDashboard({ spaceKey: key, excluded: true, now }), selected };
  }

  const scan = await scanReadableDocuments({ spaceKey: key, documentRepository, canReadDocument });
  const readableIds = scan.documents.map((document) => document.documentId);
  const canReadCached = cachedReadCheck(scan.allowedByDocument, canReadDocument);

  const [counts, documents, findings, drift] = await Promise.all([
    readableIds.length
      ? annotationRepository.countBySpace(key, { documentIds: readableIds })
      : zeroCounts(),
    readableIds.length
      ? annotationRepository.countByDocumentInSpace(key, {
          limit: DASHBOARD_DOCUMENT_LIMIT,
          documentIds: readableIds,
        })
      : [],
    searchFindings({
      spaceKey: key,
      category,
      priority,
      status,
      limit: DASHBOARD_FINDING_LIMIT,
      annotationRepository,
      configRepository,
      canReadDocument: canReadCached,
    }),
    readableIds.length
      ? annotationRepository.recentDrift(key, { limit: DASHBOARD_DRIFT_LIMIT, documentIds: readableIds })
      : [],
  ]);

  const coverage = coverageFromDocuments(scan.documents);
  const currentVersionByDocument = new Map(scan.documents.map((document) => [document.documentId, document.currentVersion]));

  return {
    spaceKey: key,
    excluded: false,
    selected,
    generatedAt: now.toISOString(),
    coverage,
    coveragePartial: scan.partial,
    hiddenDocuments: scan.hiddenDocuments,
    counts,
    documents,
    // Each finding carries the page's live version so the UI can mark a finding whose page has
    // been edited since it was written. The scan already knows it; no extra read.
    findings: findings.findings.map((finding) => ({
      ...finding,
      pageCurrentVersion: currentVersionByDocument.get(finding.documentId) ?? null,
      // The money and the date in the quote, read deterministically. The reader decides whether a
      // finding is urgent from these, not from a label the model chose.
      exposure: readExposure(finding.quoteExcerpt, { now, category: finding.category }),
    })),
    findingCount: findings.count,
    drift,
    // The table is a page, not the corpus: say so rather than implying the totals are the rows.
    findingsTruncated: findings.count >= DASHBOARD_FINDING_LIMIT,
    // Keyed off analysed pages, not live ones: a space full of pages nobody has analysed yet
    // has nothing to filter, and saying "no findings match these filters" there would be a lie.
    empty: counts.total === 0 && coverage.analyzed === 0,
  };
}

async function scanReadableDocuments({ spaceKey, documentRepository, canReadDocument }) {
  const all = await documentRepository.listBySpace(spaceKey, { limit: DASHBOARD_DOCUMENT_SCAN_LIMIT });
  const allowedByDocument = new Map();

  // When the Authorize API is unavailable each check is an as-user request to Confluence. Doing
  // them one at a time put a 500-page space over the 25 s resolver limit, which surfaced as a
  // dashboard that never loaded. A small window keeps the requests honest without serialising them.
  for (let start = 0; start < all.length; start += READ_CHECK_CONCURRENCY) {
    const window = all.slice(start, start + READ_CHECK_CONCURRENCY);
    await Promise.all(
      window.map(async (document) => {
        let allowed = false;
        try {
          allowed = Boolean(await canReadDocument(document.documentId));
        } catch {
          allowed = false;
        }
        allowedByDocument.set(String(document.documentId), allowed);
      }),
    );
  }

  const documents = all.filter((document) => allowedByDocument.get(String(document.documentId)) === true);

  return {
    documents,
    allowedByDocument,
    partial: all.length >= DASHBOARD_DOCUMENT_SCAN_LIMIT,
    hiddenDocuments: documents.length < all.length,
  };
}

/** Coverage over the pages the reader may open. Trashed rows are not part of the reader's view. */
function coverageFromDocuments(documents) {
  const coverage = zeroCoverage();
  for (const document of documents) {
    if (document.indexState === 'trashed') continue;
    coverage.live += 1;
    if (document.indexState === 'indexing') coverage.indexing += 1;
    if (document.analyzedVersion === null || document.analyzedVersion === undefined) {
      coverage.unanalyzed += 1;
    } else if (Number(document.currentVersion) > Number(document.analyzedVersion)) {
      coverage.stale += 1;
    } else {
      coverage.analyzed += 1;
    }
  }
  return coverage;
}

function cachedReadCheck(allowedByDocument, canReadDocument) {
  return async (documentId) => {
    const key = String(documentId);
    if (allowedByDocument.has(key)) return allowedByDocument.get(key);
    let allowed = false;
    try {
      allowed = Boolean(await canReadDocument(documentId));
    } catch {
      allowed = false;
    }
    allowedByDocument.set(key, allowed);
    return allowed;
  };
}

function emptyDashboard({ spaceKey, excluded, now }) {
  return {
    spaceKey,
    excluded,
    generatedAt: now.toISOString(),
    coverage: zeroCoverage(),
    coveragePartial: false,
    hiddenDocuments: false,
    counts: zeroCounts(),
    documents: [],
    findings: [],
    findingCount: 0,
    findingsTruncated: false,
    drift: [],
    empty: true,
  };
}
