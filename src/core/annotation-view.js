import { priorityRank } from './taxonomy.js';

/**
 * What the macro is allowed to show: annotations for the version that was actually analyzed, and
 * nothing that has been superseded. Old versions stay in the table for history, but a page must
 * never display a finding the current text no longer contains.
 *
 * Pure and deterministic, so the rendering rules are tested without a Forge runtime.
 */
export function buildAnnotationView({ document = null, annotations = [], verdicts = {} }) {
  if (!document || document.analyzedVersion === null || document.analyzedVersion === undefined) {
    return { status: 'not_analyzed', analyzedVersion: null, currentVersion: null, stale: false, counts: {}, annotations: [] };
  }

  const current = annotations
    .filter((annotation) => annotation.versionNumber === document.analyzedVersion)
    .filter((annotation) => annotation.status !== 'superseded')
    .sort(
      (left, right) =>
        priorityRank(left.priority) - priorityRank(right.priority) || (left.spanStart ?? 0) - (right.spanStart ?? 0),
    );

  const counts = {};
  for (const annotation of current) {
    counts[annotation.priority] = (counts[annotation.priority] ?? 0) + 1;
  }

  // A page edited after analysis still renders the analyzed version, because those findings
  // describe text the reader can still see. The badge is the honest part: it says the page has
  // moved on, and the automatic run lands a few minutes later.
  const currentVersion = Number.isInteger(document.currentVersion) ? document.currentVersion : null;
  const stale = currentVersion !== null && currentVersion > document.analyzedVersion;

  return {
    status: current.length === 0 ? 'empty' : 'ok',
    analyzedVersion: document.analyzedVersion,
    currentVersion,
    stale,
    documentTitle: document.title ?? null,
    counts,
    annotations: current.map((annotation) => {
      // The human verdict behind a verified/rejected/resolved status, when the read path
      // resolved one from annotation_events. Null on machine statuses and on legacy rows
      // that predate verdict events: the status alone is still shown, just unattributed.
      const verdict = verdicts[annotation.id] ?? null;
      return {
        id: annotation.id,
        category: annotation.category,
        priority: annotation.priority,
        status: annotation.status,
        quoteExcerpt: annotation.quoteExcerpt,
        spanStart: annotation.spanStart,
        spanEnd: annotation.spanEnd,
        authorAccountId: annotation.authorAccountId,
        authorSource: annotation.authorSource,
        createdAt: annotation.createdAt instanceof Date ? annotation.createdAt.toISOString() : annotation.createdAt,
        verdict: verdict
          ? {
              actorAccountId: verdict.actorAccountId ?? null,
              at: verdict.at instanceof Date ? verdict.at.toISOString() : (verdict.at ?? null),
            }
          : null,
      };
    }),
  };
}
