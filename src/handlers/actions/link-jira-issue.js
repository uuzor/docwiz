import { createJiraIssue } from '../../core/use-cases/create-jira-issue.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';
import { ForgeJiraClient } from '../../infrastructure/jira/jira-client.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';

/**
 * Rovo action: create one Jira task for a finding and link it back.
 *
 * The verb is CREATE and the actor comes from Forge function context, never the payload. The
 * use case refuses a finding on a page the caller cannot read, runs Jira `.asUser()`, and
 * reuses an existing task link instead of creating duplicates. This action is intentionally not
 * listed as an MCP tool: external tools stay read-only.
 */
export async function handler(payload = {}, context = {}) {
  const canReadDocument = createCanReadDocument();
  const annotationId = String(payload?.annotationId ?? '').trim();
  const actorAccountId = context?.principal?.accountId ?? context?.accountId ?? null;

  if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };
  if (!actorAccountId) return { ok: false, reason: 'no_actor' };

  try {
    return await createJiraIssue({
      annotationId,
      actorAccountId: String(actorAccountId),
      at: new Date(),
      siteUrl: payload?.siteUrl ? String(payload.siteUrl) : null,
      annotationRepository: new SqlAnnotationRepository(),
      documentRepository: new SqlDocumentRepository(),
      configRepository: new SqlConfigRepository(),
      jiraClient: new ForgeJiraClient(),
      canReadDocument,
    });
  } catch (error) {
    if (error?.code === 'NOT_AUTHORIZED') return { ok: false, reason: 'not_authorized' };
    if (error?.code === 'JIRA_LINK_NOT_SAVED') {
      return { ok: false, reason: 'jira_link_not_saved', message: error.message ?? String(error) };
    }
    return { ok: false, reason: 'jira_failed', message: error?.message ?? String(error) };
  }
}
