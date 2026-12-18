import { priorityRank } from './taxonomy.js';

/**
 * Calibration is the publication policy, applied after a candidate has been anchored to real
 * text. Validation asks "is this true?"; calibration asks "is this worth a reader's attention?"
 * A finding can be perfectly true and still be noise, so the two steps stay separate.
 *
 * The numbers are deliberately conservative. A missed risk is a missed risk, but a false one
 * teaches people to ignore the feature — and at space scale it buries the real findings.
 */

/** Below this the model is guessing, so the finding is not worth storing at all. */
export const CONFIDENCE_FLOOR = 0.45;

/** Backstop for a model that ignores the prompt. The prompt is the mechanism, not this. */
export const MAX_FINDINGS_PER_PAGE = 8;

/**
 * @returns {{
 *   kept: object[],
 *   suppressed: { lowConfidence: number, overlapping: number, overCap: number, keys: string[] },
 * }}
 */
export function calibrate({
  annotations = [],
  confidenceFloor = CONFIDENCE_FLOOR,
  maxFindings = MAX_FINDINGS_PER_PAGE,
} = {}) {
  assertPolicy({ confidenceFloor, maxFindings });

  const suppressed = { lowConfidence: 0, overlapping: 0, overCap: 0, keys: [] };

  const aboveFloor = [];
  for (const annotation of annotations) {
    if (isConfidentEnough(annotation, confidenceFloor)) {
      aboveFloor.push(annotation);
    } else {
      suppressed.lowConfidence += 1;
      suppressed.keys.push(keyOf(annotation));
    }
  }

  const merged = mergeOverlaps(aboveFloor, suppressed);
  const kept = applyCap(merged, maxFindings, suppressed);

  return { kept: sortForDisplay(kept), suppressed };
}

/**
 * Two findings on one sentence are one finding. The winner is the stronger claim: severity first,
 * then confidence, then the longer span, which carries more of the sentence's meaning.
 */
function mergeOverlaps(annotations, suppressed) {
  const kept = [];

  for (const annotation of [...annotations].sort(bySpanStart)) {
    const index = kept.findIndex((entry) => overlaps(entry, annotation));

    if (index === -1) {
      kept.push(annotation);
      continue;
    }

    suppressed.overlapping += 1;
    suppressed.keys.push(keyOf(annotation));
    if (isStronger(annotation, kept[index])) kept[index] = annotation;
  }

  return kept;
}

function applyCap(annotations, maxFindings, suppressed) {
  const ranked = [...annotations].sort(bySeverityThenConfidence);
  const kept = ranked.slice(0, maxFindings);

  for (const annotation of ranked.slice(maxFindings)) {
    suppressed.overCap += 1;
    suppressed.keys.push(keyOf(annotation));
  }

  return kept;
}

/** Display order matches what the analyzer produced: severity, then position in the text. */
function sortForDisplay(annotations) {
  return [...annotations].sort(
    (left, right) => priorityRank(left.priority) - priorityRank(right.priority) || bySpanStart(left, right),
  );
}

function isConfidentEnough(annotation, confidenceFloor) {
  // A finding without a usable confidence cannot be defended, so it is treated as below the floor.
  return typeof annotation.confidence === 'number' && annotation.confidence >= confidenceFloor;
}

function overlaps(left, right) {
  if (!Number.isInteger(left.spanStart) || !Number.isInteger(left.spanEnd)) return false;
  if (!Number.isInteger(right.spanStart) || !Number.isInteger(right.spanEnd)) return false;
  return left.spanStart < right.spanEnd && right.spanStart < left.spanEnd;
}

function isStronger(candidate, incumbent) {
  const byRank = priorityRank(candidate.priority) - priorityRank(incumbent.priority);
  if (byRank !== 0) return byRank < 0;

  const byConfidence = (candidate.confidence ?? 0) - (incumbent.confidence ?? 0);
  if (byConfidence !== 0) return byConfidence > 0;

  return spanLength(candidate) > spanLength(incumbent);
}

function spanLength(annotation) {
  return Number.isInteger(annotation.spanStart) && Number.isInteger(annotation.spanEnd)
    ? annotation.spanEnd - annotation.spanStart
    : 0;
}

function bySpanStart(left, right) {
  return (left.spanStart ?? 0) - (right.spanStart ?? 0) || spanLength(right) - spanLength(left);
}

function bySeverityThenConfidence(left, right) {
  return (
    priorityRank(left.priority) - priorityRank(right.priority) ||
    (right.confidence ?? 0) - (left.confidence ?? 0) ||
    bySpanStart(left, right)
  );
}

/** Matches the key `retirePrevious` uses, so a suppressed finding can be retired with a reason. */
export function keyOf(annotation) {
  return `${annotation.category}:${annotation.quoteHash}`;
}

function assertPolicy({ confidenceFloor, maxFindings }) {
  if (typeof confidenceFloor !== 'number' || !(confidenceFloor >= 0 && confidenceFloor <= 1)) {
    throw new TypeError(`confidenceFloor must be within 0..1, got ${confidenceFloor}`);
  }
  if (!Number.isInteger(maxFindings) || maxFindings < 1) {
    throw new TypeError(`maxFindings must be a positive integer, got ${maxFindings}`);
  }
}
