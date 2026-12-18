import { priorityRank } from './taxonomy.js';

/**
 * Calibration is the publication policy, applied after a candidate has been anchored to real
 * text. Validation asks "is this true?"; calibration asks "is this worth a reader's attention?"
 * A finding can be perfectly true and still be noise, so the two steps stay separate.
 *
 * The numbers are deliberately conservative. A missed risk is a missed risk, but a false one
 * teaches people to ignore the feature — and at space scale it buries the real findings.
 */

/**
 * Same number as `MIN_CONFIDENCE` in analyze.js, deliberately: one threshold for "trust this
 * without a human" and one for "publish this at all". Measured on the five corpus documents with
 * v3, 0.70 costs no golden finding and drops the model's own least-confident tail. Above 0.80 the
 * model's confidences stop separating good from bad and golden findings start disappearing.
 */
export const CONFIDENCE_FLOOR = 0.7;

/**
 * A backstop for a model that ignores the prompt, not the mechanism — the prompt is. It was 8,
 * and 8 dropped a real action item from a page the model had 10 candidates for. 12 still bounds a
 * runaway page without cutting a dense one.
 */
export const MAX_FINDINGS_PER_PAGE = 12;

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

  // Merge first: a restatement of a confident finding is a duplicate, not a doubtful one, and
  // counting it as low confidence would blame the wrong thing.
  const merged = mergeOverlaps(annotations, suppressed, confidenceFloor);

  const aboveFloor = [];
  for (const annotation of merged) {
    if (isConfidentEnough(annotation, confidenceFloor)) {
      aboveFloor.push(annotation);
    } else {
      suppressed.lowConfidence += 1;
      suppressed.keys.push(keyOf(annotation));
    }
  }

  const kept = applyCap(aboveFloor, maxFindings, suppressed);

  return { kept: sortForDisplay(kept), suppressed };
}

/**
 * Two findings on one sentence are one finding. The winner is the strongest *publishable*
 * claim: a finding at or above the confidence floor beats one below it (an unpublished
 * critical finding is worth less than a published high one), then severity, then confidence,
 * then the longer span, which carries more of the sentence's meaning.
 */
function mergeOverlaps(annotations, suppressed, confidenceFloor) {
  const kept = [];

  for (const annotation of [...annotations].sort(bySpanStart)) {
    const index = kept.findIndex((entry) => overlaps(entry, annotation));

    if (index === -1) {
      kept.push(annotation);
      continue;
    }

    // Record the loser, whichever side it is on: `suppressed.keys` is how retirePrevious
    // distinguishes "policy chose not to publish" from "the text disappeared", and naming
    // the winner there would silently retire a replaced incumbent for the wrong reason.
    suppressed.overlapping += 1;
    if (isStronger(annotation, kept[index], confidenceFloor)) {
      suppressed.keys.push(keyOf(kept[index]));
      kept[index] = annotation;
    } else {
      suppressed.keys.push(keyOf(annotation));
    }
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

function isStronger(candidate, incumbent, confidenceFloor) {
  // Eligibility first: without it, a severe-but-unconfident claim wins the merge and then
  // dies at the floor, taking its confident restatement down with it — zero findings for
  // a sentence that held a perfectly publishable one.
  const byEligibility =
    Number(isConfidentEnough(candidate, confidenceFloor)) - Number(isConfidentEnough(incumbent, confidenceFloor));
  if (byEligibility !== 0) return byEligibility > 0;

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
