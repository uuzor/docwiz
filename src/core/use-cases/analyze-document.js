import { createHash } from 'node:crypto';

import { MAX_LIST_LIMIT } from '../../ports/annotation-repository.js';

import { buildAnnotations } from '../analyze.js';
import { calibrate } from '../calibrate.js';
import { classifyDrift, driftKey } from '../drift.js';
import { annotationId } from '../ids.js';
import { readAnalysisSettings } from '../analysis-settings.js';
import { parseCandidates } from '../extract.js';
import { assertInstant } from '../instant.js';
import { DEFAULT_PROMPT_VERSION, buildAnalysisPrompt } from '../prompt.js';
import { hashQuote } from '../quote.js';
import { locateQuote, segmentText } from '../spans.js';
import { MAX_QUOTE_EXCERPT } from '../taxonomy.js';
import { writeIndexedVersion } from './index-document.js';

/**
 * Statuses the analyzer owns. A human verdict (`verified`, `rejected`, `resolved`) is never
 * superseded or retired by re-analysis: the text changed, but the decision is history.
 */
export const MACHINE_STATUSES = Object.freeze(['inferred', 'needs_verification']);

/**
 * A verified finding is carried into the new page version as `needs_reverification` so the
 * original decision does not vanish from the product after an edit. `needs_reverification` is
 * carried again on later edits until a person rules on the new version.
 */
export const CARRY_DECISION_STATUSES = Object.freeze(['verified', 'needs_reverification']);

/**
 * The one path from a stored document to stored annotations. Every dependency is a port, so this
 * runs against fixtures and in-memory repositories in tests and against Confluence, Forge SQL and
 * Forge LLMs in production without a branch.
 *
 * `now` is required for the same reason verdict instants are: annotation ids and event ids are
 * derived from their inputs, so a retried run has to reproduce the same values.
 *
 * @returns {Promise<{
 *   documentId: string, version: number, kept: number, inserted: number, updated: number,
 *   superseded: number, retired: number, reverified: number, dropped: Array<{reason: string}>,
 *   suppressed: { lowConfidence: number, overlapping: number, overCap: number, keys: string[] },
 *   usage: { tokensIn: number, tokensOut: number }, model: string|null,
 * }>}
 */
export async function analyzeDocument({
  documentId,
  version = null,
  source,
  documentRepository,
  annotationRepository,
  llm,
  now,
  promptVersion = DEFAULT_PROMPT_VERSION,
  maxCompletionTokens = 8000,
  // Null means "follow the publication floor": the trust threshold (needs_verification)
  // and the calibration floor are one number in production, read from app_config, so
  // tuning one without the other cannot quietly split them. An explicit value still
  // wins, for tests that exercise the status rule in isolation.
  minConfidence = null,
  configRepository = null,
  confidenceFloor = null,
  maxFindings = null,
  corpusRepository = null,
}) {
  if (!documentId) throw new TypeError('analyzeDocument needs a documentId');
  assertInstant(now, 'analyzeDocument now');

  const snapshot = await source.fetchDocument(documentId, version);
  const versionNumber = snapshot?.ref?.version;
  if (!Number.isInteger(versionNumber)) {
    throw new TypeError('source.fetchDocument must return an integer ref.version');
  }
  if (!snapshot?.ref?.spaceId) {
    throw new TypeError('source.fetchDocument must return ref.spaceId: documents.space_id is required');
  }

  const text = source.extractText(snapshot);
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error(`Document ${documentId} has no extractable text`);
  }

  // The corpus is refreshed from the body we already hold, before the model is called: an edit is
  // the only signal that a page changed, and this is the only place that has both the body and the
  // version. It runs first so a quota refusal or a model failure still leaves the blocks current —
  // and so a failure here costs nothing but a retry.
  if (corpusRepository) {
    await writeIndexedVersion({
      documentId,
      snapshot,
      text,
      documentRepository,
      corpusRepository,
      now,
    });
  }

  // Read the policy before building annotations: the needs-verification threshold inside
  // buildAnnotations follows the same floor calibration will publish at (see minConfidence).
  const settings = await readAnalysisSettings({ configRepository, spaceKey: snapshot.ref.spaceKey });

  const segments = segmentText(text);
  const messages = buildAnalysisPrompt({ segments, title: snapshot.ref.title, version: promptVersion });
  const response = await llm.complete({ messages, maxCompletionTokens });

  const parsed = parseCandidates(response.text);
  const { annotations, dropped } = buildAnnotations({
    documentId,
    versionNumber,
    text,
    segments,
    candidates: parsed.candidates,
    author: snapshot.author,
    authorSource: snapshot.authorSource,
    createdAt: now,
    minConfidence: minConfidence ?? confidenceFloor ?? settings.confidenceFloor,
  });

  // Validation keeps what is true; calibration keeps what is worth a reader's attention. The
  // thresholds are read per space so they can be tuned against real output without a deploy.
  const { kept: publishable, suppressed } = calibrate({
    annotations,
    confidenceFloor: confidenceFloor ?? settings.confidenceFloor,
    maxFindings: maxFindings ?? settings.maxFindings,
  });

  // Analyzing an older version must not move the document backwards. Page events are delivered
  // out of order and retried, so a late run for v3 can land after v5; both versions are what the
  // crawl and the UI use to decide what is stale and which findings belong on the page.
  const existing = await documentRepository.findById(documentId);
  const analyzedVersion = Math.max(existing?.analyzedVersion ?? 0, versionNumber);

  await documentRepository.upsert({
    documentId,
    sourceKind: snapshot.ref.sourceKind,
    spaceKey: snapshot.ref.spaceKey,
    spaceId: snapshot.ref.spaceId,
    title: snapshot.ref.title,
    currentVersion: Math.max(existing?.currentVersion ?? 0, versionNumber),
    analyzedVersion,
    contentHash: createHash('sha256').update(text).digest('hex'),
    tokenEstimate: Math.ceil(text.length / 4),
    // Analysis does not index. Claiming `indexed` here made the state mean "analysed", which is the
    // lie that hid the missing corpus layer; the crawl owns these two fields now.
    indexState: existing?.indexState ?? 'pending',
    indexedAt: existing?.indexedAt ?? null,
    lastAnalyzedAt: now,
    updatedAt: now,
  });
  await documentRepository.markAnalyzed(documentId, { version: analyzedVersion, at: now });

  // Drift is decided before anything is written, because the classification has to reach both the
  // new rows (added/carried) and the old ones (removed/unflagged) in the same run: a crash between
  // the two halves would leave a changelog that says something happened without saying to what.
  // Verified findings are kept out of machine drift and carried separately below.
  const allPrior = (await annotationRepository.listByDocument(documentId, { limit: MAX_LIST_LIMIT })).filter(
    (annotation) => annotation.versionNumber < versionNumber,
  );
  const prior = allPrior.filter((annotation) => MACHINE_STATUSES.includes(annotation.status));
  const decidedPrior = allPrior.filter((annotation) => CARRY_DECISION_STATUSES.includes(annotation.status));
  const drift = classifyDrift({
    previous: prior,
    next: publishable,
    text,
    versionNumber,
    suppressedKeys: suppressed.keys,
  });

  // A verified finding on an older version must not disappear from the active product after an
  // edit. Carry it into the new version as `needs_reverification` (or reuse the matching new model
  // finding), then supersede the old row; its verdict events remain in the append-only history.
  const carriedDecisions = carryDecisionsForward({
    decisions: decidedPrior,
    next: drift.next,
    text,
    documentId,
    versionNumber,
    now,
  });

  let inserted = 0;
  let updated = 0;
  for (const annotation of drift.next) {
    const outcome = await annotationRepository.upsertAnalysis(annotation);
    if (outcome === 'inserted') inserted += 1;
    else updated += 1;
  }

  let reverified = 0;
  for (const { previous, replacement } of carriedDecisions) {
    if (
      await annotationRepository.supersede(previous.id, replacement.id, {
        at: now,
        reason: 'reverify_after_edit',
        changeKind: replacement.changeKind ?? null,
        changedAtVersion: versionNumber,
      })
    ) {
      reverified += 1;
    }
  }

  const { superseded, retired } = await retirePrevious({
    documentId,
    versionNumber,
    annotations: drift.next,
    vanished: drift.previous,
    annotationRepository,
    at: now,
  });

  return {
    documentId,
    version: versionNumber,
    kept: publishable.length,
    inserted,
    updated,
    superseded,
    retired,
    reverified,
    dropped: [...parsed.dropped, ...dropped],
    suppressed,
    drift: drift.counts,
    usage: response.usage ?? { tokensIn: 0, tokensOut: 0 },
    model: response.model ?? null,
  };
}

/**
 * Plans the carried-forward rows for verified findings. Mutates the matching new finding's status
 * when the model re-flagged the same quote, and appends a new annotation when it did not. The
 * caller upserts all new rows before superseding the old decisions.
 */
function carryDecisionsForward({ decisions, next, text, documentId, versionNumber, now }) {
  const byKey = new Map(next.map((annotation) => [driftKey(annotation), annotation]));
  const carried = [];

  for (const previous of decisions) {
    const matching = byKey.get(driftKey(previous));
    if (matching) {
      matching.status = 'needs_reverification';
      matching.changeKind = matching.changeKind ?? 'carried';
      matching.changedAtVersion = versionNumber;
      carried.push({ previous, replacement: matching });
      continue;
    }

    const span = locateQuote(text, previous.quoteExcerpt);
    const excerpt = span
      ? text.slice(span.start, span.end).slice(0, MAX_QUOTE_EXCERPT)
      : previous.quoteExcerpt.slice(0, MAX_QUOTE_EXCERPT);
    const quoteHash = span ? hashQuote(excerpt) : previous.quoteHash;
    const replacement = {
      ...previous,
      id: annotationId({
        documentId,
        versionNumber,
        category: previous.category,
        quoteHash,
        spanStart: span?.start ?? null,
      }),
      versionNumber,
      status: 'needs_reverification',
      spanStart: span?.start ?? null,
      spanEnd: span?.end ?? null,
      quoteHash,
      quoteExcerpt: excerpt,
      createdAt: now,
      supersededBy: null,
      changeKind: span ? 'carried' : 'removed',
      changedAtVersion: versionNumber,
    };
    next.push(replacement);
    byKey.set(driftKey(replacement), replacement);
    carried.push({ previous, replacement });
  }

  return carried;
}

/**
 * Re-analysis does not delete anything. A previous annotation that is still present in the new
 * version is superseded by its replacement; one that vanished is retired with no successor. Both
 * are skipped when a human has already ruled on it, because that verdict outranks the model.
 *
 * `vanished` comes from `classifyDrift`, which already checked whether the quoted words are still
 * on the page. That check is why the retirement reason is not a guess: `unflagged` means the text
 * survived and the model changed its mind, `removed` means the words it quoted are gone.
 */
async function retirePrevious({ documentId, versionNumber, annotations, vanished, annotationRepository, at }) {
  const replacements = new Map(annotations.map((annotation) => [driftKey(annotation), annotation.id]));
  const classifications = new Map(vanished.map((annotation) => [annotation.id, annotation]));
  let superseded = 0;
  let retired = 0;

  for (const annotation of vanished) {
    const replacementId = replacements.get(driftKey(annotation));
    const changeKind = classifications.get(annotation.id)?.changeKind ?? null;

    if (replacementId) {
      if (
        await annotationRepository.supersede(annotation.id, replacementId, {
          at,
          reason: 'reanalyzed',
          changeKind,
          changedAtVersion: versionNumber,
        })
      ) {
        superseded += 1;
      }
    } else {
      const reason =
        changeKind === 'removed'
          ? 'no_longer_present'
          : changeKind === 'unflagged'
            ? 'unflagged_but_present'
            : 'suppressed_by_calibration';
      if (
        await annotationRepository.retire(annotation.id, {
          at,
          reason,
          changeKind,
          changedAtVersion: versionNumber,
        })
      ) {
        retired += 1;
      }
    }
  }

  return { superseded, retired };
}
