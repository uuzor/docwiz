import { Queue } from '@forge/events';
import { makeResolver } from '@forge/resolver';

import { timedResolvers } from './timing.js';

import { getProgress, readSettings, saveSettings, startIndex, stopIndex } from '../core/use-cases/admin-settings.js';
import { startSpaceAnalysis } from '../core/use-cases/start-space-analysis.js';
import { ConfluenceSource } from '../infrastructure/confluence/confluence-source.js';
import { SqlConfigRepository } from '../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../infrastructure/storage/sql/repositories/document-repository.js';
import { SqlJobRepository } from '../infrastructure/storage/sql/repositories/job-repository.js';
import { SqlLlmUsageRepository } from '../infrastructure/storage/sql/repositories/llm-usage-repository.js';
import { SqlSpaceRepository } from '../infrastructure/storage/sql/repositories/space-repository.js';

/**
 * The settings screen. Every resolver here is a short read or write: the crawl they start runs in
 * a consumer, because a resolver that crawled would be killed at 25 seconds with a half-written
 * page and no cursor saved.
 *
 * Nothing here runs on install. The first screen an admin sees says, in effect, "pick a space" —
 * an app that starts indexing 10,000 pages the moment it is installed is a spending surprise.
 */
const deps = () => ({
  configRepository: new SqlConfigRepository(),
  spaceRepository: new SqlSpaceRepository(),
  documentRepository: new SqlDocumentRepository(),
  jobRepository: new SqlJobRepository(),
  llmUsageRepository: new SqlLlmUsageRepository(),
});

const resolvers = {
  getSettings: async () => {
    const settings = await readSettings({
      ...deps(),
      // The listing is the only Confluence call on this screen. It is allowed to fail: the
      // configured spaces still render, with the failure reported, so caps and exclusions stay
      // editable when the app cannot read the site.
      spaceSource: new ConfluenceSource(),
    });

    // One line per load: what the screen was told about each row. When a button misbehaves, this
    // is the difference between reading the state and guessing at it.
    console.log(
      JSON.stringify({
        component: 'get-settings',
        listingError: settings.listingError ?? null,
        jira: {
          configured: settings.jira?.configured ?? false,
          projectKey: settings.jira?.projectKey ?? null,
          issueType: settings.jira?.issueType ?? null,
        },
        spaces: settings.spaces.map((space) => ({
          key: space.spaceKey,
          state: space.state,
          stalled: space.stalled,
          selected: space.selected,
          excluded: space.excluded,
          stopRequested: space.stopRequested,
        })),
      }),
    );

    return settings;
  },

  saveSettings: async (request) => saveSettings({ ...deps(), input: request?.payload ?? {} }),

  startIndex: async (request) => {
    const result = await startIndex({
      ...deps(),
      spaceKey: request?.payload?.spaceKey ? String(request.payload.spaceKey) : null,
      queue: new Queue({ key: 'crawl' }),
    });

    console.log(JSON.stringify({ component: 'start-index', ...result }));
    return result;
  },

  // One-click model analysis for indexed pages that are unanalyzed or stale. Explicit admin
  // action (costs model credits), budget-aware and deduped per document version.
  startAnalysis: async (request) =>
    startSpaceAnalysis({
      ...deps(),
      spaceKey: request?.payload?.spaceKey ? String(request.payload.spaceKey) : null,
      queue: new Queue({ key: 'analysis' }),
      requestedBy: request?.context?.accountId ?? null,
      now: new Date(),
    }),

  stopIndex: async (request) =>
    stopIndex({
      ...deps(),
      spaceKey: request?.payload?.spaceKey ? String(request.payload.spaceKey) : null,
    }),

  getProgress: async (request) =>
    getProgress({
      ...deps(),
      spaceKey: request?.payload?.spaceKey ? String(request.payload.spaceKey) : null,
    }),
};

export const handler = makeResolver(timedResolvers(resolvers));
