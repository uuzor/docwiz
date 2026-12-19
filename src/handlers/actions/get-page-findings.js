import { readAnnotationView } from '../../core/use-cases/read-annotation-view.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { withSchemaRetry } from '../../infrastructure/storage/sql/schema-retry.js';

/**
 * Rovo action / MCP tool: findings for one Confluence page.
 *
 * This is the same use case and the same SQL read as the macro's getAnnotations resolver,
 * so a tool caller receives exactly the payload the macro renders — including the stale flag
 * and the human verdict attached to each finding. It reads stored annotations only: it never
 * calls the model and never fetches the page body.
 *
 * The Forge action contract passes (payload, context). `documentId` is the declared input;
 * the payload context (when invoked from a Confluence page) is a fallback, never an
 * authorisation source.
 */
export async function handler(payload = {}, context = {}) {
  const canReadDocument = createCanReadDocument();
  const documentId = String(
    payload?.documentId ??
      payload?.context?.confluence?.contentId ??
      context?.confluence?.contentId ??
      '',
  ).trim();

  return withSchemaRetry(() =>
    readAnnotationView({
      documentId,
      documentRepository: new SqlDocumentRepository(),
      annotationRepository: new SqlAnnotationRepository(),
      canReadDocument,
    }),
  );
}
