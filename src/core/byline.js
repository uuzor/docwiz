/**
 * The compact summary shown in the Confluence page byline for the contentBylineItem module's
 * dynamicProperties handler. Pure so the wording is testable without a Forge runtime.
 *
 * A restricted view says nothing about the page (no count, no title). "not_analyzed" invites the
 * reader to open the popup and request analysis. Everything else reads from the same view the
 * macro shows, so the byline and the macro cannot disagree.
 */
import { AWAITING_REVIEW_STATUSES } from './taxonomy.js';

const PRIORITY_ORDER = ['critical', 'high', 'medium', 'low'];
const PRIORITY_LABELS = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

export function bylineProperties(view) {
  if (!view || view.status === 'restricted') {
    return { title: 'docwiz', tooltip: 'Findings are restricted for your account' };
  }
  if (view.status === 'not_analyzed') {
    return { title: 'docwiz · not analyzed', tooltip: 'Open docwiz to analyze this page' };
  }

  const annotations = view.annotations ?? [];
  if (view.status === 'empty' || annotations.length === 0) {
    return {
      title: 'docwiz · no findings',
      tooltip: view.stale ? 'This page changed after it was analyzed' : 'No findings were identified on this page',
    };
  }

  const counts = view.counts ?? {};
  const top = PRIORITY_ORDER.find((priority) => Number(counts[priority] ?? 0) > 0) ?? null;
  const needsReview = annotations.filter((annotation) => AWAITING_REVIEW_STATUSES.includes(annotation.status)).length;

  return {
    title: `docwiz · ${annotations.length} finding${annotations.length === 1 ? '' : 's'}${
      top ? ` · ${PRIORITY_LABELS[top]}` : ''
    }`,
    tooltip: [
      top ? `Top priority: ${PRIORITY_LABELS[top]}` : null,
      needsReview > 0 ? `${needsReview} need review` : null,
      view.stale ? 'Page changed since analysis' : null,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
