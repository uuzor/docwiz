import { createHash } from 'node:crypto';

import { buildAnnotations } from '../analyze.js';
import { calibrate } from '../calibrate.js';
import { readAnalysisSettings } from '../analysis-settings.js';
import { parseCandidates } from '../extract.js';
import { assertInstant } from '../instant.js';
import { DEFAULT_PROMPT_VERSION, buildAnalysisPrompt } from '../prompt.js';
import { segmentText } from '../spans.js';
import { writeIndexedVersion } from './index-document.js';

/**
 * Statuses the analyzer owns. A human verdict (`verified`, `rejected`, `resolved`) is never
 * superseded or retired by re-analysis: the text changed, but the decision is history.
 */
export const MACHINE_STATUSES = Object.freeze(['inferred', 'needs_verification']);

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
 *   superseded: number, retired: number, dropped: Array<{reason: string}>,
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

  let inserted = 0;
  let updated = 0;
  for (const annotation of publishable) {
    const outcome = await annotationRepository.upsertAnalysis(annotation);
    if (outcome === 'inserted') inserted += 1;
    else updated += 1;
  }

  const { superseded, retired } = await retirePrevious({
    documentId,
    versionNumber,
    annotations: publishable,
    suppressedKeys: suppressed.keys,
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
    dropped: [...parsed.dropped, ...dropped],
    suppressed,
    usage: response.usage ?? { tokensIn: 0, tokensOut: 0 },
    model: response.model ?? null,
  };
}

/**
 * Re-analysis does not delete anything. A previous annotation that is still present in the new
 * version is superseded by its replacement; one that vanished is retired with no successor. Both
 * are skipped when a human has already ruled on it, because that verdict outranks the model.
 */
async function retirePrevious({ documentId, versionNumber, annotations, suppressedKeys = [], annotationRepository, at }) {
  const replacements = new Map(
    annotations.map((annotation) => [`${annotation.category}:${annotation.quoteHash}`, annotation.id]),
  );
  // A finding the policy chose not to publish is still in the text. Retiring it as "no longer
  // present" would be a false statement in the audit trail.
  const suppressed = new Set(suppressedKeys);

  const previous = await annotationRepository.listByDocument(documentId);
  let superseded = 0;
  let retired = 0;

  for (const annotation of previous) {
    if (annotation.versionNumber >= versionNumber) continue;
    if (!MACHINE_STATUSES.includes(annotation.status)) continue;

    const replacementId = replacements.get(`${annotation.category}:${annotation.quoteHash}`);

    if (replacementId) {
      if (await annotationRepository.supersede(annotation.id, replacementId, { at, reason: 'reanalyzed' })) {
        superseded += 1;
      }
    } else {
      const reason = suppressed.has(`${annotation.category}:${annotation.quoteHash}`)
        ? 'suppressed_by_calibration'
        : 'no_longer_present';
      if (await annotationRepository.retire(annotation.id, { at, reason })) retired += 1;
    }
  }

  return { superseded, retired };
}
