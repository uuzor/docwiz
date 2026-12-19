import { annotationId } from './ids.js';
import { scorePriority } from './priority.js';
import { hashQuote } from './quote.js';
import { locateQuote } from './spans.js';
import { CATEGORIES, MAX_QUOTE_EXCERPT, priorityRank } from './taxonomy.js';

/** Below this, a human has to look before anyone acts on it. */
export const MIN_CONFIDENCE = 0.7;

/** Model prose is a sentence for a reviewer, not a document: capped, and flattened to one line. */
export const MAX_REASON = 140;
export const MAX_NEXT_STEP = 140;

/**
 * Turns model output into annotations. Everything here is deterministic: the model only
 * proposes quotes and categories, and every proposal is checked against the real document.
 *
 * Two rules are not negotiable:
 * - no quote in the text, no annotation (this is how hallucinations are refused);
 * - authorship comes from the `author` argument only. Anything the model says about people is
 *   ignored by construction, because attribution is the product.
 */
export function buildAnnotations({
  documentId,
  versionNumber,
  text,
  segments = [],
  candidates,
  author = null,
  authorSource = 'version_history',
  createdAt,
  minConfidence = MIN_CONFIDENCE,
}) {
  if (!documentId) throw new TypeError('buildAnnotations needs a documentId');
  if (typeof text !== 'string') throw new TypeError('buildAnnotations needs the document text');
  if (!(createdAt instanceof Date)) throw new TypeError('buildAnnotations needs createdAt as a Date');

  const segmentsById = new Map(segments.map((segment) => [segment.id, segment]));
  const accepted = new Map();
  const dropped = [];

  for (const candidate of candidates) {
    const segment = candidate.segmentId ? segmentsById.get(candidate.segmentId) : null;
    const span = locateQuote(text, candidate.quote, { from: segment?.start ?? 0 });

    if (!span) {
      dropped.push({ reason: 'quote_not_found', candidate });
      continue;
    }
    if (segment && span.end > segment.end) {
      dropped.push({ reason: 'quote_outside_segment', candidate });
      continue;
    }
    if (!CATEGORIES.includes(candidate.category)) {
      dropped.push({ reason: 'unknown_category', candidate });
      continue;
    }

    const excerpt = text.slice(span.start, span.end);
    // Both are the model's words, shown beside the quote so a reviewer can check them against it.
    // They are never facts about people: ownership stays null until a deterministic extractor
    // resolves it (W1), so nothing the model says here can become attribution.
    const reason = cleanText(candidate.reason, MAX_REASON);
    const nextStep = cleanText(candidate.nextStep, MAX_NEXT_STEP);
    const quoteHash = hashQuote(excerpt);
    const ranking = scorePriority({
      category: candidate.category,
      modelPriority: candidate.priority,
      quote: excerpt,
    });

    const annotation = {
      id: annotationId({
        documentId,
        versionNumber,
        category: candidate.category,
        quoteHash,
        spanStart: span.start,
      }),
      documentId,
      versionNumber,
      category: candidate.category,
      priority: ranking.priority,
      // Every model finding starts awaiting human review. Confidence is shown to the reviewer as
      // a signal, never as a reason to skip the human step the product promises.
      status: 'needs_verification',
      confidence: candidate.confidence,
      anchorType: 'page-xhtml',
      blockId: segment?.id ?? null,
      spanStart: span.start,
      spanEnd: span.end,
      quoteHash,
      quoteExcerpt: excerpt.slice(0, MAX_QUOTE_EXCERPT),
      reason,
      nextStep,
      authorAccountId: author?.accountId ?? null,
      authorSource,
      createdAt,
      supersededBy: null,
    };

    const existing = accepted.get(annotation.id);
    if (existing === undefined || (annotation.confidence ?? 0) > (existing.confidence ?? 0)) {
      accepted.set(annotation.id, annotation);
    }
  }

  const annotations = [...accepted.values()].sort(
    (left, right) => priorityRank(left.priority) - priorityRank(right.priority) || left.spanStart - right.spanStart,
  );

  return { annotations, dropped };
}

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text === '' ? null : text.slice(0, max);
}
