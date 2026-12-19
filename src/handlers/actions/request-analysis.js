import { Queue } from '@forge/events';

import { requestAnalysis } from '../../core/use-cases/request-analysis.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';

/**
 * Rovo action: queues an analysis for one page and returns immediately.
 *
 * The verb is CREATE (it spends model budget), so automation-triggered Rovo agents will not
 * invoke it, and it is deliberately left out of the MCP tool list until the cost guard is
 * exposed. The account id comes from the Forge function context (context.principal), never
 * from the model-supplied payload.
 */
export async function handler(payload = {}, context = {}) {
  const canReadDocument = createCanReadDocument();
  const documentId = String(payload?.documentId ?? payload?.context?.confluence?.contentId ?? '').trim();
  if (!documentId) return { queued: false, reason: 'missing_document_id' };

  const requestedBy =
    context?.principal?.accountId ?? context?.accountId ?? payload?.context?.accountId ?? null;

  try {
    return await requestAnalysis({
      documentId,
      queue: new Queue({ key: 'analysis' }),
      now: new Date(),
      requestedBy,
      canReadDocument,
    });
  } catch (error) {
    if (error?.code === 'NOT_AUTHORIZED') return { queued: false, reason: 'not_authorized' };
    throw error;
  }
}
