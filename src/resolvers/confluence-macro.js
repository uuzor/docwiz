import { Queue } from '@forge/events';
import Resolver from '@forge/resolver';

import { buildAnnotationView } from '../core/annotation-view.js';
import { SqlAnnotationRepository } from '../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../infrastructure/storage/sql/repositories/document-repository.js';

/**
 * Resolvers are the 25-second boundary: they read from SQL and enqueue work. They never call a
 * model, because a model call can outlive the invocation and Forge would kill it mid-flight.
 */
const resolver = new Resolver();

resolver.define('getAnnotations', async (request) => {
  const documentId = contentIdOf(request);
  if (!documentId) return buildAnnotationView({});

  const documents = new SqlDocumentRepository();
  const annotations = new SqlAnnotationRepository();

  const document = await documents.findById(documentId);
  if (!document) return buildAnnotationView({});

  return buildAnnotationView({ document, annotations: await annotations.listByDocument(documentId) });
});

resolver.define('requestAnalysis', async (request) => {
  const documentId = contentIdOf(request);
  if (!documentId) return { queued: false, reason: 'this macro is not attached to a page' };

  // The instant is stamped here, once. The consumer reuses it on every retry, so a retried job
  // writes the same supersession events instead of a second audit trail.
  await new Queue({ key: 'analysis' }).push({
    body: {
      documentId,
      requestedAt: new Date().toISOString(),
      requestedBy: request?.context?.accountId ?? null,
    },
  });

  return { queued: true, documentId };
});

function contentIdOf(request) {
  return String(request?.context?.extension?.content?.id ?? '');
}

export const handler = resolver.getDefinitions();
