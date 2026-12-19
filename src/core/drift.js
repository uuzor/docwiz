import { locateQuote } from './spans.js';

/**
 * What happened to a finding between two analysed versions of the same page.
 *
 * The point of the distinction is honesty. A finding disappearing from a new analysis is not the
 * same event as the sentence it quoted disappearing from the page, and neither is the same as the
 * model simply not flagging it this time. Collapsing all three into "resolved" would put a claim
 * in the audit trail that nobody checked.
 */
export const DRIFT_KINDS = Object.freeze(['added', 'carried', 'removed', 'unflagged']);

/** Findings are the same finding across versions when the category and the quoted words match. */
export function driftKey(annotation) {
  return `${annotation.category}:${annotation.quoteHash}`;
}

/**
 * @param {object} input
 * @param {Array<object>} input.previous findings from strictly older versions, machine-owned only
 * @param {Array<object>} input.next findings just produced for `versionNumber`
 * @param {string} input.text the page text the new findings were read from
 * @param {number} input.versionNumber the version just analysed
 * @param {string[]} [input.suppressedKeys] findings the policy withheld although they are still present
 */
export function classifyDrift({ previous = [], next = [], text = '', versionNumber, suppressedKeys = [] }) {
  if (!Number.isInteger(versionNumber)) throw new TypeError('classifyDrift needs an integer versionNumber');

  // No older findings means there is nothing to compare against: a first analysis is not "every
  // finding is new", and a re-run at the same version is not drift at all.
  const compared = previous.length > 0;
  const priorByKey = new Map(previous.map((annotation) => [driftKey(annotation), annotation]));
  const nextKeys = new Set(next.map(driftKey));
  const suppressed = new Set(suppressedKeys);
  const counts = { added: 0, carried: 0, removed: 0, unflagged: 0 };

  const carried = next.map((annotation) => {
    if (!compared) return { ...annotation, changeKind: null, changedAtVersion: null };

    const kind = priorByKey.has(driftKey(annotation)) ? 'carried' : 'added';
    counts[kind] += 1;
    return { ...annotation, changeKind: kind, changedAtVersion: versionNumber };
  });

  // Every prior finding is returned, including the ones that survived: the caller supersedes those
  // against their replacement, and superseding is a write it must not have to re-derive here.
  const prior = previous.map((annotation) => {
    if (nextKeys.has(driftKey(annotation))) {
      return { ...annotation, changeKind: null, changedAtVersion: null };
    }

    // Calibration withheld it; the text still supports it. That is a policy decision, not drift,
    // so it is left unclassified and the retirement event carries the reason.
    if (suppressed.has(driftKey(annotation))) {
      return { ...annotation, changeKind: null, changedAtVersion: null };
    }

    const kind = locateQuote(text, annotation.quoteExcerpt) ? 'unflagged' : 'removed';
    counts[kind] += 1;
    return { ...annotation, changeKind: kind, changedAtVersion: versionNumber };
  });

  return { compared, next: carried, previous: prior, counts };
}
