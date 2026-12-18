import { createHash } from 'node:crypto';

import { buildAnnotations, MIN_CONFIDENCE } from '../analyze.js';
import { parseCandidates } from '../extract.js';
import { assertInstant } from '../instant.js';
import { DEFAULT_PROMPT_VERSION, buildAnalysisPrompt } from '../prompt.js';
import { segmentText } from '../spans.js';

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
  minConfidence = MIN_CONFIDENCE,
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
    minConfidence,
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
    indexState: 'indexed',
    indexedAt: now,
    lastAnalyzedAt: now,
    updatedAt: now,
  });
  await documentRepository.markAnalyzed(documentId, { version: analyzedVersion, at: now });

  let inserted = 0;
  let updated = 0;
  for (const annotation of annotations) {
    const outcome = await annotationRepository.upsertAnalysis(annotation);
    if (outcome === 'inserted') inserted += 1;
    else updated += 1;
  }

  const { superseded, retired } = await retirePrevious({
    documentId,
    versionNumber,
    annotations,
    annotationRepository,
    at: now,
  });

  return {
    documentId,
    version: versionNumber,
    kept: annotations.length,
    inserted,
    updated,
    superseded,
    retired,
    dropped: [...parsed.dropped, ...dropped],
    usage: response.usage ?? { tokensIn: 0, tokensOut: 0 },
    model: response.model ?? null,
  };
}

/**
 * Re-analysis does not delete anything. A previous annotation that is still present in the new
 * version is superseded by its replacement; one that vanished is retired with no successor. Both
 * are skipped when a human has already ruled on it, because that verdict outranks the model.
 */
async function retirePrevious({ documentId, versionNumber, annotations, annotationRepository, at }) {
  const replacements = new Map(
    annotations.map((annotation) => [`${annotation.category}:${annotation.quoteHash}`, annotation.id]),
  );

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
    } else if (await annotationRepository.retire(annotation.id, { at, reason: 'no_longer_present' })) {
      retired += 1;
    }
  }

  return { superseded, retired };
}
