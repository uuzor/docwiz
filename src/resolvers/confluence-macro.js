import { Queue } from '@forge/events';
import { makeResolver } from '@forge/resolver';

import { readJiraSettings } from '../core/jira-settings.js';
import { VERDICT_STATUSES } from '../core/taxonomy.js';
import { createJiraIssue as createJiraIssueUseCase } from '../core/use-cases/create-jira-issue.js';
import { readAnnotationView } from '../core/use-cases/read-annotation-view.js';
import { readFullQuote } from '../core/use-cases/read-full-quote.js';
import { requestAnalysis as requestPageAnalysis } from '../core/use-cases/request-analysis.js';
import { verifyAnnotation } from '../core/use-cases/verify-annotation.js';
import { createCanReadDocument } from '../infrastructure/authorization/confluence-authorization.js';
import { ConfluenceSource } from '../infrastructure/confluence/confluence-source.js';
import { ForgeJiraClient } from '../infrastructure/jira/jira-client.js';
import { SqlAnnotationRepository } from '../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../infrastructure/storage/sql/repositories/document-repository.js';
import { withSchemaRetry } from '../infrastructure/storage/sql/schema-retry.js';

/**
 * Resolvers are the 25-second boundary: they read from SQL and enqueue work. They never call a
 * model, because a model call can outlive the invocation and Forge would kill it mid-flight.
 *
 * Built with `makeResolver`, not a hand-constructed Resolver: the Forge bundler's interop hands
 * back the module namespace for the default import, so constructing it throws "namespaceObject
 * is not a constructor" at load and every invoke fails. The named factory has no interop step
 * and returns the handler Forge expects.
 */
export const handler = makeResolver({
  getAnnotations: async (request) => {
    const documentId = contentIdOf(request);
    if (!documentId) return readAnnotationView({ documentId: null });

    const documents = new SqlDocumentRepository();
    const annotations = new SqlAnnotationRepository();
    const canReadDocument = createCanReadDocument();

    return withSchemaRetry(async () => {
      const [view, jira] = await Promise.all([
        readAnnotationView({
          documentId,
          documentRepository: documents,
          annotationRepository: annotations,
          canReadDocument,
        }),
        readJiraSettings({ configRepository: new SqlConfigRepository() }),
      ]);

      return {
        ...view,
        // Only the configured target, never secrets, and never on a restricted page view.
        jira:
          view.status === 'restricted'
            ? null
            : {
                configured: jira.configured,
                projectKey: jira.projectKey,
                issueType: jira.issueType || jira.defaultIssueType,
              },
      };
    });
  },

  // The quote behind one finding, on demand. One Confluence read per opened card, never on load.
  getFullQuote: async (request) => {
    const documentId = contentIdOf(request);
    const annotationId = request?.payload?.annotationId ?? null;
    if (!documentId) return { ok: false, reason: 'missing_document_id' };
    const canReadDocument = createCanReadDocument();

    return withSchemaRetry(() =>
      readFullQuote({
        annotationId,
        documentId,
        annotationRepository: new SqlAnnotationRepository(),
        source: new ConfluenceSource(),
        canReadDocument,
      }),
    );
  },

  requestAnalysis: async (request) => {
    const documentId = contentIdOf(request);
    if (!documentId) return { queued: false, reason: 'this macro is not attached to a page' };
    const canReadDocument = createCanReadDocument();

    // The instant is stamped here, once. The consumer reuses it on every retry, so a retried job
    // writes the same supersession events instead of a second audit trail.
    //
    // This manual path deliberately bypasses the enqueueAnalysis gates — excluded spaces
    // and the daily token budget — because a user clicking Analyze asked for this page.
    // The spend is still ledgered by the consumer, so it counts against the space budget
    // for the next automatic call. See core/budget.js.
    try {
      return await requestPageAnalysis({
        documentId,
        queue: new Queue({ key: 'analysis' }),
        now: new Date(),
        requestedBy: request?.context?.accountId ?? null,
        canReadDocument,
      });
    } catch (error) {
      if (error?.code === 'NOT_AUTHORIZED') return { queued: false, reason: 'not_authorized' };
      throw error;
    }
  },

  /**
   * Records a human verdict on one finding. The repository writes the event before projecting
   * the status, so the audit trail (who, when) survives even if the status write is lost.
   *
   * The actor is taken from the resolver context, never from the payload: identity supplied by
   * the client is not identity. The instant is stamped once here per click invocation, because
   * the verdict event id is derived from (annotation, status, actor, instant) — a Forge retry
   * of this same invocation reuses it instead of duplicating the audit row.
   */
  verifyAnnotation: async (request) => {
    const annotationId = String(request?.payload?.annotationId ?? '');
    const status = String(request?.payload?.status ?? '');
    const actorAccountId = request?.context?.accountId ? String(request.context.accountId) : null;

    // Bad input is answered, not thrown: the macro renders the reason next to the finding
    // instead of replacing the whole list with a resolver error.
    if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };
    if (!VERDICT_STATUSES.includes(status)) return { ok: false, reason: 'invalid_verdict', status };
    if (!actorAccountId) return { ok: false, reason: 'no_actor' };
    const canReadDocument = createCanReadDocument();

    try {
      return await verifyAnnotation({
        annotationId,
        status,
        actorAccountId,
        at: new Date(),
        annotationRepository: new SqlAnnotationRepository(),
        canReadDocument,
      });
    } catch (error) {
      if (error?.code === 'NOT_AUTHORIZED') return { ok: false, reason: 'not_authorized' };
      throw error;
    }
  },

  // One-way Jira handoff from the page macro, for findings a reviewer has already verified.
  createJiraIssue: async (request) => {
    const annotationId = String(request?.payload?.annotationId ?? '');
    const actorAccountId = request?.context?.accountId ? String(request.context.accountId) : null;
    if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };
    if (!actorAccountId) return { ok: false, reason: 'no_actor' };
    const canReadDocument = createCanReadDocument();

    try {
      return await createJiraIssueUseCase({
        annotationId,
        actorAccountId,
        at: new Date(),
        siteUrl: request?.payload?.siteUrl ? String(request.payload.siteUrl) : null,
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
  },
});

function contentIdOf(request) {
  return String(request?.context?.extension?.content?.id ?? '');
}
