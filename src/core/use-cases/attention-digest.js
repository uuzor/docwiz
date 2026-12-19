import { priorityRank } from '../taxonomy.js';
import { spaceDashboard } from './space-dashboard.js';

/**
 * "What needs attention in this space this week?" — the answer Rovo asks for, composed from the
 * dashboard rather than from a second set of queries. Everything it returns has already been
 * through the dashboard's permission checks, so the digest can never show a page its reader
 * cannot open, and the numbers it quotes are the same ones the screen quotes.
 *
 * Grouped by page, because that is the unit a reader acts on: a finding is a sentence, but the
 * fix happens in a page. Priority order inside a group, severity order between groups.
 */

export const DIGEST_WINDOW_DAYS = 7;
export const DIGEST_PAGE_LIMIT = 10;
export const DIGEST_FINDINGS_PER_PAGE = 5;

/** A finding still needs someone: inferred and needs-verification are unverified, verified is not done. */
const UNRESOLVED = new Set(['inferred', 'needs_verification', 'needs_reverification', 'verified']);
const AWAITING_REVIEW = new Set(['inferred', 'needs_verification', 'needs_reverification']);

const EMPTY_SUMMARY = Object.freeze({
  pagesNeedingAttention: 0,
  unresolved: 0,
  critical: 0,
  high: 0,
  needsVerification: 0,
  sampledFindings: 0,
  changedSince: 0,
  stalePages: 0,
});

/**
 * @param {object} input
 * @param {string} input.spaceKey one space per call, like search-findings
 * @param {Date|string|null} [input.since] window start; defaults to seven days before `now`
 * @param {Date} [input.now]
 */
export async function attentionDigest({
  spaceKey,
  since = null,
  now = new Date(),
  documentRepository,
  annotationRepository,
  configRepository,
  canReadDocument,
}) {
  const key = spaceKey ? String(spaceKey).trim() : '';
  if (!key) throw new TypeError('attentionDigest needs a spaceKey');
  resolveSince(since, now);

  const dashboard = await spaceDashboard({
    spaceKey: key,
    documentRepository,
    annotationRepository,
    configRepository,
    canReadDocument,
    now,
  });

  return digestFromDashboard({ dashboard, spaceKey: key, since, now });
}

/**
 * Builds the digest from a dashboard the caller already loaded. The dashboard resolver uses this
 * to render the same "This week" summary the Rovo/MCP tool returns without scanning permissions a
 * second time.
 */
export function digestFromDashboard({ dashboard, spaceKey = null, since = null, now = new Date() }) {
  if (!dashboard) throw new TypeError('digestFromDashboard needs a dashboard');
  const key = String(spaceKey ?? dashboard.spaceKey ?? '').trim();
  if (!key) throw new TypeError('digestFromDashboard needs a spaceKey');
  const windowStart = resolveSince(since, now);

  const truncated = {
    pages: dashboard.documents.length >= DIGEST_PAGE_LIMIT,
    findings: dashboard.findingsTruncated,
    changed: (dashboard.drift?.length ?? 0) >= 20,
  };

  if (dashboard.excluded) {
    return {
      spaceKey: key,
      excluded: true,
      generatedAt: now.toISOString(),
      since: windowStart.toISOString(),
      headline: `${key} is excluded, so nothing is indexed or analysed there and there is nothing to report.`,
      summary: { ...EMPTY_SUMMARY },
      pages: [],
      changed: [],
      truncated,
    };
  }

  const unresolved = dashboard.findings.filter((finding) => UNRESOLVED.has(finding.status));
  const changed = (dashboard.drift ?? [])
    .filter((row) => inWindow(row.lastAnalyzedAt, windowStart))
    .map((row) => ({
      documentId: row.documentId,
      documentTitle: row.documentTitle ?? null,
      changeKind: row.changeKind,
      priority: row.priority,
      quoteExcerpt: row.quoteExcerpt,
      changedAtVersion: row.changedAtVersion,
      sensitivity: row.sensitivity ?? null,
    }));

  const pages = groupByPage({ unresolved, rollup: dashboard.documents }).slice(0, DIGEST_PAGE_LIMIT);

  const summary = {
    pagesNeedingAttention: dashboard.documents.length,
    unresolved: pages.reduce((total, page) => total + page.counts.total, 0),
    critical: pages.reduce((total, page) => total + page.counts.critical, 0),
    high: pages.reduce((total, page) => total + page.counts.high, 0),
    needsVerification: pages.reduce((total, page) => total + page.counts.needsVerification, 0),
    sampledFindings: unresolved.length,
    changedSince: changed.length,
    stalePages: Number(dashboard.coverage?.stale ?? 0),
  };

  return {
    spaceKey: key,
    excluded: false,
    generatedAt: now.toISOString(),
    since: windowStart.toISOString(),
    headline: buildHeadline({ spaceKey: key, summary, windowStart, truncated }),
    summary,
    pages,
    changed,
    truncated,
  };
}

/**
 * The window is on the analysis instant, not on the finding: a re-analysis is what produced the
 * change, so `lastAnalyzedAt` is the only timestamp that can honestly date it. A row without one
 * is left out rather than guessed into this week.
 */
function inWindow(value, windowStart) {
  if (!value) return false;
  const at = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(at.getTime()) && at.getTime() >= windowStart.getTime();
}

function resolveSince(since, now) {
  if (since === null || since === undefined || since === '') {
    return new Date(now.getTime() - DIGEST_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  }

  const parsed = since instanceof Date ? since : new Date(String(since));
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(`attentionDigest since must be a date, got ${String(since)}`);
  }
  return parsed;
}

/**
 * Pages come from the rollup when it has them, because the rollup counts every row while the
 * finding list is capped: quoting the sample as if it were the total is how a digest under-reports.
 */
function groupByPage({ unresolved, rollup }) {
  const byDocument = new Map();
  for (const finding of unresolved) {
    const group = byDocument.get(finding.documentId) ?? [];
    group.push(finding);
    byDocument.set(finding.documentId, group);
  }

  const pages = [];

  for (const row of rollup) {
    const findings = (byDocument.get(row.documentId) ?? [])
      .sort((left, right) => priorityRank(left.priority) - priorityRank(right.priority))
      .map(toDigestFinding);

    pages.push({
      documentId: row.documentId,
      title: row.documentTitle ?? null,
      // Sensitivity is page metadata carried by the findings; a page with no sampled finding
      // reports none rather than a guess.
      sensitivity: findings[0]?.sensitivity ?? null,
      counts: {
        total: Number(row.total ?? 0),
        critical: Number(row.critical ?? 0),
        high: Number(row.high ?? 0),
        needsVerification: Number(row.needsVerification ?? 0),
      },
      findings: findings.slice(0, DIGEST_FINDINGS_PER_PAGE),
      findingsTruncated: findings.length > DIGEST_FINDINGS_PER_PAGE,
    });

    byDocument.delete(row.documentId);
  }

  // A page with findings but no rollup row should not disappear from a digest; keep it, marked by
  // the fact that its counts come from the sample.
  for (const [documentId, findings] of byDocument) {
    const sampled = findings.map(toDigestFinding);
    pages.push({
      documentId,
      title: findings[0].documentTitle ?? null,
      sensitivity: sampled[0]?.sensitivity ?? null,
      counts: {
        total: sampled.length,
        critical: sampled.filter((finding) => finding.priority === 'critical').length,
        high: sampled.filter((finding) => finding.priority === 'high').length,
        needsVerification: sampled.filter((finding) => AWAITING_REVIEW.has(finding.status)).length,
      },
      findings: sampled.slice(0, DIGEST_FINDINGS_PER_PAGE),
      findingsTruncated: sampled.length > DIGEST_FINDINGS_PER_PAGE,
    });
  }

  return pages.sort(
    (left, right) =>
      right.counts.critical - left.counts.critical ||
      right.counts.high - left.counts.high ||
      right.counts.total - left.counts.total ||
      String(left.title ?? '').localeCompare(String(right.title ?? '')),
  );
}

function toDigestFinding(finding) {
  return {
    id: finding.id,
    category: finding.category,
    priority: finding.priority,
    status: finding.status,
    quoteExcerpt: finding.quoteExcerpt,
    reason: finding.reason ?? null,
    nextStep: finding.nextStep ?? null,
    changeKind: finding.changeKind ?? null,
    sensitivity: finding.sensitivity ?? null,
    documentId: finding.documentId,
  };
}

function buildHeadline({ spaceKey, summary, windowStart, truncated }) {
  const day = windowStart.toISOString().slice(0, 10);

  if (summary.pagesNeedingAttention === 0) {
    return `${spaceKey}: nothing needs attention — no unresolved findings on the pages analysed so far.`;
  }

  const pages = `${summary.pagesNeedingAttention} page${summary.pagesNeedingAttention === 1 ? '' : 's'}${
    truncated?.pages ? ' (at least)' : ''
  } need attention`;
  const parts = [
    pages,
    `${summary.critical} critical`,
    `${summary.high} high`,
    `${summary.needsVerification} awaiting review`,
  ];

  const changed = summary.changedSince > 0 ? ` ${summary.changedSince} finding${summary.changedSince === 1 ? '' : 's'} changed since ${day}.` : '';

  return `${spaceKey}: ${parts.join(', ')}.${changed}`;
}
