import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from '../../ports/annotation-repository.js';
import { EXCLUDED_SPACES_KEY, isSpaceExcluded, parseExcludedSpaces } from '../corpus.js';
import { ANNOTATION_STATUSES, assertOneOf, CATEGORIES, PRIORITIES } from '../taxonomy.js';
import { sensitivityFromLabels } from '../sensitivity.js';
import { resolveVerdicts } from '../verdicts.js';

/**
 * The cross-document search behind the search-findings Rovo action, its MCP tool and (later)
 * the space dashboard. It searches exactly one space: the tool description tells the agent so,
 * because a cross-space scan is neither cheap nor authorised here.
 *
 * The returned rows follow the same "what a reader may see" rules as the macro view —
 * analyzed version only, not superseded, not on a trashed page — applied across documents by
 * the repository, and then the reader's Confluence permission is re-checked per candidate
 * document through `canReadDocument` (Architecture §10.7): SQL cannot express Confluence
 * permissions. The candidate set is hard-capped at MAX_SEARCH_LIMIT rows per query, and the
 * permission check runs on the distinct documents present in that candidate set, not once
 * per annotation. A denied or failed check excludes that document's rows.
 *
 * An excluded space is a normal empty result, not an error: the corpus rule says exclusion
 * blocks the space, and an agent asking about it should be told "nothing", not handed
 * another space's data.
 */
export async function searchFindings({
  spaceKey,
  category = null,
  priority = null,
  status = null,
  limit = null,
  annotationRepository,
  configRepository,
  canReadDocument,
}) {
  const key = spaceKey ? String(spaceKey).trim() : '';
  if (!key) throw new TypeError('searchFindings needs a spaceKey');
  if (!annotationRepository) throw new TypeError('searchFindings needs an annotationRepository');
  if (!configRepository) throw new TypeError('searchFindings needs a configRepository');
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('searchFindings needs canReadDocument: a read path must be authorised');
  }

  const wantedCategory = normaliseEnum(category, CATEGORIES, 'category');
  const wantedPriority = normaliseEnum(priority, PRIORITIES, 'priority');
  // The dashboard filters by status; the agent-facing tool does not expose it.
  const wantedStatus = normaliseEnum(status, ANNOTATION_STATUSES, 'status');

  const excluded = parseExcludedSpaces(await configRepository.get(EXCLUDED_SPACES_KEY));
  if (isSpaceExcluded(key, excluded)) {
    return { spaceKey: key, excluded: true, count: 0, findings: [] };
  }

  const requested = clampLimit(limit);

  // Page through bounded candidate queries until the requested number of readable findings is
  // found. A single 50-row cap would let findings on an unreadable page fill every slot and hide
  // readable findings behind them; the batch cap keeps the walk bounded.
  const readable = new Map();
  const visible = [];
  const MAX_CANDIDATE_BATCHES = 10;
  let offset = 0;

  for (let batch = 0; batch < MAX_CANDIDATE_BATCHES && visible.length < requested; batch += 1) {
    const candidates = await annotationRepository.searchBySpace(key, {
      category: wantedCategory,
      priority: wantedPriority,
      status: wantedStatus,
      limit: MAX_SEARCH_LIMIT,
      offset,
    });
    if (!candidates || candidates.length === 0) break;

    for (const annotation of candidates) {
      if (!readable.has(annotation.documentId)) {
        let allowed = false;
        try {
          allowed = Boolean(await canReadDocument(annotation.documentId));
        } catch {
          allowed = false;
        }
        readable.set(annotation.documentId, allowed);
      }
      if (!readable.get(annotation.documentId)) continue;

      visible.push(annotation);
      if (visible.length >= requested) break;
    }

    if (candidates.length < MAX_SEARCH_LIMIT) break;
    offset += candidates.length;
  }

  // Who signed off, for the rows this reader may see. The dashboard shows a verifier beside the
  // status; without this a verified finding would read as anonymous machine output.
  const verdicts = await resolveVerdicts(visible, annotationRepository);

  // Handoff links are read in one batch, not one query per row. A repository fake without the
  // batch method (older tests) simply has no links.
  const linksByAnnotation = new Map();
  if (visible.length > 0 && typeof annotationRepository.listLinksForAnnotations === 'function') {
    const links = await annotationRepository.listLinksForAnnotations(visible.map((annotation) => annotation.id));
    for (const link of links ?? []) {
      const list = linksByAnnotation.get(link.annotationId) ?? [];
      list.push(link);
      linksByAnnotation.set(link.annotationId, list);
    }
  }

  return {
    spaceKey: key,
    excluded: false,
    count: visible.length,
    findings: visible.map((annotation) =>
      toFinding(annotation, verdicts[annotation.id] ?? null, linksByAnnotation.get(annotation.id) ?? []),
    ),
  };
}

function normaliseEnum(value, allowed, label) {
  if (value === null || value === undefined || value === '') return null;
  return assertOneOf(String(value).trim().toLowerCase(), allowed, label);
}

function clampLimit(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_SEARCH_LIMIT;
  const parsed = Math.trunc(Number(value));
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_SEARCH_LIMIT;
  return Math.min(parsed, MAX_SEARCH_LIMIT);
}

/** The DTO an agent or dashboard consumes: enough to cite a finding, never a whole page. */
function toFinding(annotation, verdict = null, links = []) {
  return {
    id: annotation.id,
    documentId: annotation.documentId,
    documentTitle: annotation.documentTitle ?? null,
    spaceKey: annotation.spaceKey ?? null,
    versionNumber: annotation.versionNumber,
    analyzedVersion: annotation.documentAnalyzedVersion ?? null,
    currentVersion: annotation.documentCurrentVersion ?? null,
    documentIndexState: annotation.documentIndexState ?? null,
    pageChanged:
      Number.isInteger(annotation.documentCurrentVersion) &&
      Number.isInteger(annotation.documentAnalyzedVersion) &&
      annotation.documentCurrentVersion > annotation.documentAnalyzedVersion,
    documentUpdatedAt:
      annotation.documentUpdatedAt instanceof Date
        ? annotation.documentUpdatedAt.toISOString()
        : (annotation.documentUpdatedAt ?? null),
    category: annotation.category,
    priority: annotation.priority,
    status: annotation.status,
    confidence: annotation.confidence ?? null,
    quoteExcerpt: annotation.quoteExcerpt,
    sensitivity: sensitivityFromLabels(annotation.documentLabels),
    reason: annotation.reason ?? null,
    nextStep: annotation.nextStep ?? null,
    changeKind: annotation.changeKind ?? null,
    changedAtVersion: annotation.changedAtVersion ?? null,
    spanStart: annotation.spanStart ?? null,
    spanEnd: annotation.spanEnd ?? null,
    authorAccountId: annotation.authorAccountId ?? null,
    authorSource: annotation.authorSource,
    verifierAccountId: verdict?.actorAccountId ?? null,
    verifiedAt: verdict?.at instanceof Date ? verdict.at.toISOString() : (verdict?.at ?? null),
    // One-way handoff only: key + link metadata, never a mirrored Jira status or assignee.
    linkedIssues: links
      .filter((link) => link.targetType === 'jira_issue')
      .map((link) => ({
        id: link.id,
        key: link.targetId,
        relation: link.relation,
        createdAt: link.createdAt instanceof Date ? link.createdAt.toISOString() : (link.createdAt ?? null),
      })),
    createdAt: annotation.createdAt instanceof Date ? annotation.createdAt.toISOString() : annotation.createdAt,
  };
}
