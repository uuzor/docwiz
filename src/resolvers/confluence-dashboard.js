import { Queue } from '@forge/events';
import { makeResolver } from '@forge/resolver';

import { timedResolvers } from './timing.js';

import { readJiraSettings } from '../core/jira-settings.js';
import { VERDICT_STATUSES } from '../core/taxonomy.js';
import { readSettings, startIndex } from '../core/use-cases/admin-settings.js';
import { digestFromDashboard } from '../core/use-cases/attention-digest.js';
import { createJiraIssue as createJiraIssueUseCase } from '../core/use-cases/create-jira-issue.js';
import { readFullQuote } from '../core/use-cases/read-full-quote.js';
import { spaceDashboard } from '../core/use-cases/space-dashboard.js';
import { verifyAnnotation } from '../core/use-cases/verify-annotation.js';
import { createCanReadDocument } from '../infrastructure/authorization/confluence-authorization.js';
import { ConfluenceSource } from '../infrastructure/confluence/confluence-source.js';
import { ForgeJiraClient } from '../infrastructure/jira/jira-client.js';
import { SqlAnnotationRepository } from '../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlSpaceRepository } from '../infrastructure/storage/sql/repositories/space-repository.js';
import { withSchemaRetry } from '../infrastructure/storage/sql/schema-retry.js';

/**
 * The site dashboard. Reads only: every number is a query over what the crawl already stored, and
 * every row is re-checked against the reader's Confluence permission before it is returned.
 *
 * The space list comes from the settings read model so the Select and the settings table agree on
 * which spaces exist, including configured spaces that the listing could not see.
 */
const deps = () => ({
  configRepository: new SqlConfigRepository(),
  spaceRepository: new SqlSpaceRepository(),
  documentRepository: new SqlDocumentRepository(),
  annotationRepository: new SqlAnnotationRepository(),
});

const text = (value) => (value === null || value === undefined || value === '' ? null : String(value).trim());

const resolvers = {
  getSpaces: async () => {
    const settings = await readSettings({ ...deps(), spaceSource: new ConfluenceSource() });

    return {
      spaces: settings.spaces.map((space) => ({
        spaceKey: space.spaceKey,
        name: space.name,
        listed: space.listed,
      })),
      listingError: settings.listingError ?? null,
    };
  },

  getDashboard: async (request) => {
    const repositories = deps();
    const canReadDocument = createCanReadDocument();
    const now = new Date();
    const [dashboard, jira] = await withSchemaRetry(() =>
      Promise.all([
        spaceDashboard({
          ...repositories,
          spaceKey: text(request?.payload?.spaceKey),
          category: text(request?.payload?.category),
          priority: text(request?.payload?.priority),
          status: text(request?.payload?.status),
          canReadDocument,
          now,
        }),
        readJiraSettings({ configRepository: repositories.configRepository }),
      ]),
    );

    return {
      ...dashboard,
      // Same digest payload Rovo/MCP returns, built from this already permission-filtered
      // dashboard so the "This week" panel does not pay for a second permission scan.
      digest: digestFromDashboard({ dashboard, spaceKey: dashboard.spaceKey, now }),
      // Only the configured target, never secrets. The modal uses this to explain why the
      // handoff button is unavailable instead of failing with a Jira 400 on click.
      jira: {
        configured: jira.configured,
        projectKey: jira.projectKey,
        issueType: jira.issueType || jira.defaultIssueType,
      },
    };
  },

  // Indexing from the dashboard: the same use case the settings screen calls, so the crawl it
  // queues is identical. Deliberately the only work trigger here — indexing costs Confluence
  // requests, not model credits, so it is safe to offer next to Refresh. Analyze stays on the
  // settings screen, where an admin is spending money on purpose.
  startIndex: async (request) => {
    const result = await withSchemaRetry(() =>
      startIndex({
        ...deps(),
        spaceKey: text(request?.payload?.spaceKey),
        queue: new Queue({ key: 'crawl' }),
      }),
    );

    console.log(JSON.stringify({ component: 'start-index', from: 'dashboard', ...result }));
    return result;
  },

  // On-demand full quote for the dashboard's Inspect modal: one re-read of the page body per
  // opened finding, never on dashboard load (same contract as the macro's getFullQuote).
  getFullQuote: async (request) =>
    withSchemaRetry(() => {
      const canReadDocument = createCanReadDocument();
      return readFullQuote({
        annotationId: text(request?.payload?.annotationId),
        documentId: text(request?.payload?.documentId),
        annotationRepository: new SqlAnnotationRepository(),
        source: new ConfluenceSource(),
        canReadDocument,
      });
    }),

  // Triage from the dashboard without visiting each page first. Actor comes from the resolver
  // context, never from the payload; the verdict is the same append-only event as the macro's.
  verifyAnnotation: async (request) => {
    const annotationId = text(request?.payload?.annotationId) ?? '';
    const status = String(request?.payload?.status ?? '');
    const actorAccountId = request?.context?.accountId ? String(request.context.accountId) : null;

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
      return { ok: false, reason: 'verdict_failed', message: error?.message ?? String(error) };
    }
  },

  // Explicit one-way Jira handoff. The reviewer clicks; the actor comes from resolver context,
  // never from the payload, and the Jira client runs as that user. Nothing here syncs Jira back.
  createJiraIssue: async (request) => {
    const annotationId = text(request?.payload?.annotationId) ?? '';
    const actorAccountId = request?.context?.accountId ? String(request.context.accountId) : null;

    if (!annotationId) return { ok: false, reason: 'missing_annotation_id' };
    if (!actorAccountId) return { ok: false, reason: 'no_actor' };
    const canReadDocument = createCanReadDocument();

    try {
      return await createJiraIssueUseCase({
        annotationId,
        actorAccountId,
        at: new Date(),
        siteUrl: text(request?.payload?.siteUrl),
        ...deps(),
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
};

export const handler = makeResolver(timedResolvers(resolvers));
