import { annotationLinkId } from '../ids.js';
import { assertInstant } from '../instant.js';
import { DEFAULT_JIRA_ISSUE_TYPE, isValidJiraProjectKey, readJiraSettings } from '../jira-settings.js';
import { assertJiraPort } from '../../ports/jira-port.js';

/**
 * One-way, explicit handoff from a finding to a Jira task.
 *
 * Docwiz owns the evidence and the review record; Jira owns assignment and execution. This use
 * case therefore only creates one task when a reviewer explicitly asks, as that reviewer, and
 * stores the link + linked audit event. It never syncs Jira status, assignee or boards back.
 *
 * Idempotency is at the link level: if this finding already has a `tracked_by` Jira link, the
 * existing task is returned and no second issue is created. The link id is deterministic from
 * the annotation and target, so a retried write converges.
 */

export const JIRA_LINK_RELATION = 'tracked_by';
export const JIRA_TARGET_TYPE = 'jira_issue';
const MAX_SUMMARY_LENGTH = 255;

const titleCase = (value) =>
  String(value ?? '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

function normaliseSiteUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.origin}${url.pathname}`.replace(/\/$/, '');
  } catch {
    return null;
  }
}

function pageLink({ siteUrl, spaceKey, documentId }) {
  const base = normaliseSiteUrl(siteUrl);
  if (!base || !documentId) return null;
  const id = encodeURIComponent(String(documentId));
  if (!spaceKey) return `${base}/pages/${id}`;
  return `${base}/spaces/${encodeURIComponent(String(spaceKey))}/pages/${id}`;
}

/**
 * What the Jira task says. Deterministic and unit-testable, and deliberately transparent about
 * missing fields: an old finding without a reason/next step says so rather than inventing one.
 */
export function buildJiraIssueDraft({ annotation, document = null, siteUrl = null }) {
  const title = document?.title ?? null;
  const spaceKey = document?.spaceKey ?? null;
  const priority = titleCase(annotation.priority);
  const category = titleCase(annotation.category);
  const pageName = title ?? `Page ${annotation.documentId}`;
  const link = pageLink({ siteUrl, spaceKey, documentId: annotation.documentId });
  const excerpt = annotation.quoteExcerpt || 'No quote stored for this finding.';

  const summary = `Docwiz ${priority} ${category}: ${pageName}`.slice(0, MAX_SUMMARY_LENGTH);

  const currentVersion = document?.currentVersion;
  const analyzedVersion = document?.analyzedVersion;
  const stale =
    Number.isInteger(currentVersion) &&
    Number.isInteger(analyzedVersion) &&
    currentVersion > analyzedVersion;

  const lines = [
    `Finding: "${excerpt}"`,
    `Why it matters: ${annotation.reason || 'Not recorded (this finding was written before reasons were captured).'}`,
    `Suggested next step: ${annotation.nextStep || 'No action suggested by the analysis.'}`,
    `Priority: ${priority} | Category: ${category} | Review status: ${titleCase(annotation.status)}`,
    `Confidence: ${
      typeof annotation.confidence === 'number' ? `${Math.round(annotation.confidence * 100)}%` : 'not recorded'
    }`,
    `Page: ${pageName}${spaceKey ? ` (space ${spaceKey})` : ''}`,
    `Analyzed page version: ${annotation.versionNumber ?? 'not recorded'}${
      annotation.spanStart !== null && annotation.spanStart !== undefined
        ? `; characters ${annotation.spanStart}–${annotation.spanEnd ?? '?'}`
        : ''
    }`,
    ...(stale
      ? [
          `Note: the page is now at version ${currentVersion}, newer than the analyzed version ${analyzedVersion}; the quoted text may have moved.`,
        ]
      : []),
    `Edited by (page history account id): ${annotation.authorAccountId || 'not recorded'}`,
    ...(link ? [`Page link: ${link}`] : []),
    `Finding id: ${annotation.id}`,
    '',
    'Created from a Docwiz finding at an explicit reviewer request. Jira owns assignment and task status; Docwiz keeps the evidence and the review record.',
  ];

  return { summary, description: lines.join('\n'), pageUrl: link, pageTitle: pageName };
}

function toLinkedIssue(link, { url = null, projectKey = null, issueType = null } = {}) {
  return {
    id: link.id,
    relation: link.relation,
    targetType: link.targetType,
    key: link.targetId,
    targetId: link.targetId,
    url: url ?? null,
    projectKey,
    issueType,
    createdAt: link.createdAt instanceof Date ? link.createdAt.toISOString() : (link.createdAt ?? null),
  };
}

async function findExistingUrl(annotationRepository, annotationId, issueKey) {
  if (typeof annotationRepository.listEvents !== 'function') return null;
  const events = await annotationRepository.listEvents(annotationId);
  const linked = [...events]
    .reverse()
    .find((event) => event.eventType === 'linked' && event.payload?.issueKey === issueKey);
  return linked?.payload?.url ?? null;
}

export async function createJiraIssue({
  annotationId,
  actorAccountId,
  at,
  siteUrl = null,
  annotationRepository,
  documentRepository = null,
  configRepository,
  jiraClient,
  canReadDocument,
}) {
  if (!annotationId) throw new TypeError('createJiraIssue needs an annotationId');
  assertInstant(at, 'createJiraIssue at');
  if (!actorAccountId) {
    throw new TypeError('createJiraIssue needs actorAccountId: attribution is the product');
  }
  if (!annotationRepository) throw new TypeError('createJiraIssue needs an annotationRepository');
  if (!configRepository) throw new TypeError('createJiraIssue needs a configRepository');
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('createJiraIssue needs canReadDocument: a write path must be authorised');
  }
  assertJiraPort(jiraClient);

  const id = String(annotationId);
  const existing = await annotationRepository.findById(id);
  if (!existing) throw new Error(`Cannot create a Jira task for unknown annotation ${id}`);

  let allowed = false;
  try {
    allowed = Boolean(await canReadDocument(existing.documentId));
  } catch {
    allowed = false;
  }
  if (!allowed) {
    const error = new Error('Not authorized to create a Jira task for this finding');
    error.code = 'NOT_AUTHORIZED';
    throw error;
  }

  const settings = await readJiraSettings({ configRepository });
  if (!settings.projectKey || !isValidJiraProjectKey(settings.projectKey)) {
    return { ok: false, reason: 'jira_not_configured', annotationId: id };
  }
  const issueType = settings.issueType || DEFAULT_JIRA_ISSUE_TYPE;

  // Idempotent at the link boundary: a reviewer clicking twice (or a UI retry) reuses the
  // existing task rather than creating a duplicate Jira issue.
  const links = await annotationRepository.listLinks(id);
  const existingLink = links.find(
    (link) => link.targetType === JIRA_TARGET_TYPE && link.relation === JIRA_LINK_RELATION,
  );
  if (existingLink) {
    const url = await findExistingUrl(annotationRepository, id, existingLink.targetId);
    return {
      ok: true,
      existing: true,
      annotationId: id,
      link: toLinkedIssue(existingLink, { url, projectKey: settings.projectKey, issueType }),
    };
  }

  const document = documentRepository ? await documentRepository.findById(existing.documentId) : null;
  const draft = buildJiraIssueDraft({ annotation: existing, document, siteUrl });

  const issue = await jiraClient.createIssue({
    projectKey: settings.projectKey,
    issueType,
    summary: draft.summary,
    description: draft.description,
  });
  if (!issue?.key) {
    throw Object.assign(new Error('Jira created no issue key'), { code: 'JIRA_REQUEST_FAILED' });
  }

  // The description already carries the page URL when the dashboard supplied siteUrl. Rovo has no
  // siteUrl, so derive the Confluence origin from the created Jira URL for the clickable remote
  // link instead of blocking the handoff. A failed remote link is reported, not fatal: the task
  // exists and the finding link below must still be saved.
  let pageUrl = draft.pageUrl;
  if (!pageUrl && issue.url && document?.spaceKey) {
    try {
      const origin = new URL(String(issue.url)).origin;
      pageUrl = `${origin}/wiki/spaces/${encodeURIComponent(String(document.spaceKey))}/pages/${encodeURIComponent(
        String(existing.documentId),
      )}`;
    } catch {
      pageUrl = null;
    }
  }

  let remoteLink = false;
  if (pageUrl) {
    try {
      remoteLink = (await jiraClient.linkIssueToPage({
        issueKey: String(issue.key),
        url: pageUrl,
        title: draft.pageTitle,
      })) === true;
    } catch {
      remoteLink = false;
    }
  }

  const linkId = annotationLinkId({
    annotationId: id,
    relation: JIRA_LINK_RELATION,
    targetType: JIRA_TARGET_TYPE,
    targetId: String(issue.key),
  });
  try {
    await annotationRepository.recordLink({
      id: linkId,
      annotationId: id,
      relation: JIRA_LINK_RELATION,
      targetType: JIRA_TARGET_TYPE,
      targetId: String(issue.key),
      actorAccountId: String(actorAccountId),
      at,
      payload: {
        issueKey: String(issue.key),
        issueId: issue.id ?? null,
        url: issue.url ?? null,
        pageUrl: pageUrl ?? null,
        remoteLink,
        projectKey: settings.projectKey,
        issueType,
        relation: JIRA_LINK_RELATION,
      },
    });
  } catch (error) {
    // The issue now exists even though the link write failed. Say so instead of reporting that
    // Jira created nothing, which would invite a retry that creates a duplicate task.
    throw Object.assign(
      new Error(
        `Jira task ${issue.key} was created, but linking it to this finding failed: ${error?.message ?? error}`,
      ),
      { code: 'JIRA_LINK_NOT_SAVED', issueKey: String(issue.key), cause: error },
    );
  }

  return {
    ok: true,
    existing: false,
    annotationId: id,
    link: {
      id: linkId,
      relation: JIRA_LINK_RELATION,
      targetType: JIRA_TARGET_TYPE,
      key: String(issue.key),
      targetId: String(issue.key),
      url: issue.url ?? null,
      remoteLink,
      projectKey: settings.projectKey,
      issueType,
      createdAt: at.toISOString(),
    },
  };
}
