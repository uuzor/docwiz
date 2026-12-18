import { priorityRank } from './taxonomy.js';

/**
 * What the macro is allowed to show: annotations for the version that was actually analyzed, and
 * nothing that has been superseded. Old versions stay in the table for history, but a page must
 * never display a finding the current text no longer contains.
 *
 * Pure and deterministic, so the rendering rules are tested without a Forge runtime.
 */
export function buildAnnotationView({ document = null, annotations = [] }) {
  if (!document || document.analyzedVersion === null || document.analyzedVersion === undefined) {
    return { status: 'not_analyzed', analyzedVersion: null, counts: {}, annotations: [] };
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

  return {
    status: current.length === 0 ? 'empty' : 'ok',
    analyzedVersion: document.analyzedVersion,
    documentTitle: document.title ?? null,
    counts,
    annotations: current.map((annotation) => ({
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
    })),
  };
}
