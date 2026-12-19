import { sensitivityFromLabels } from './sensitivity.js';
import { priorityRank } from './taxonomy.js';

/**
 * What the macro is allowed to show: annotations for the version that was actually analyzed, and
 * nothing that has been superseded. Old versions stay in the table for history, but a page must
 * never display a finding the current text no longer contains.
 *
 * Pure and deterministic, so the rendering rules are tested without a Forge runtime.
 */
export function buildAnnotationView({ document = null, annotations = [], verdicts = {}, links = [] }) {
  if (!document || document.analyzedVersion === null || document.analyzedVersion === undefined) {
    return { status: 'not_analyzed', analyzedVersion: null, currentVersion: null, stale: false, counts: {}, annotations: [] };
  }

  const linkedByAnnotation = new Map();
  for (const link of links ?? []) {
    if (link.targetType !== 'jira_issue') continue;
    const list = linkedByAnnotation.get(link.annotationId) ?? [];
    list.push({
      id: link.id,
      key: link.targetId,
      relation: link.relation,
      createdAt: link.createdAt instanceof Date ? link.createdAt.toISOString() : (link.createdAt ?? null),
    });
    linkedByAnnotation.set(link.annotationId, list);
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
    // Sensitivity belongs to the page, not the finding, so it is computed once from the labels the
    // crawler stored. Null means no recognised label, which is stated rather than guessed.
    sensitivity: sensitivityFromLabels(document.labels),
    counts,
    annotations: current.map((annotation) => {
      // The human verdict behind a verified/rejected/resolved status, when the read path
      // resolved one from annotation_events. Null on machine statuses and on legacy rows
      // that predate verdict events: the status alone is still shown, just unattributed.
      const verdict = verdicts[annotation.id] ?? null;
      return {
        id: annotation.id,
        // The version this finding was read from. Rendered beside "Edited by" so a reader cannot
        // mistake the page's editor for the author of the sentence.
        versionNumber: annotation.versionNumber,
        category: annotation.category,
        priority: annotation.priority,
        status: annotation.status,
        // The model's own certainty, shown next to the status rather than replacing it: a
        // high-confidence finding still needs a human, and the number is how a reader judges
        // whether to spend the time.
        confidence: annotation.confidence ?? null,
        quoteExcerpt: annotation.quoteExcerpt,
        // The model's own words, kept beside the quote so a reviewer can check one against the
        // other. Null on findings written before the prompt asked for them.
        reason: annotation.reason ?? null,
        nextStep: annotation.nextStep ?? null,
        // What the last analysed version did to this finding. Null when there was nothing to
        // compare against, which is different from "carried": one means unknown, the other known.
        changeKind: annotation.changeKind ?? null,
        changedAtVersion: annotation.changedAtVersion ?? null,
        spanStart: annotation.spanStart,
        spanEnd: annotation.spanEnd,
        authorAccountId: annotation.authorAccountId,
        authorSource: annotation.authorSource,
        createdAt: annotation.createdAt instanceof Date ? annotation.createdAt.toISOString() : annotation.createdAt,
        linkedIssues: linkedByAnnotation.get(annotation.id) ?? [],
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

/**
 * The view for a page the current user cannot read. Deliberately carries no title, version,
 * counts or findings: a permission check that leaks anything is not a permission check.
 */
export function restrictedAnnotationView() {
  return { ...buildAnnotationView({}), status: 'restricted' };
}
