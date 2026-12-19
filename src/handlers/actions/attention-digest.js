import { attentionDigest } from '../../core/use-cases/attention-digest.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';
import { withSchemaRetry } from '../../infrastructure/storage/sql/schema-retry.js';

/**
 * Rovo action / MCP tool: the weekly "what needs attention" answer for one space, grouped by
 * page and ordered by priority. Composed from the dashboard, so it reads SQL only — never the
 * model, never a page body — and every page in it has passed the same permission check the
 * dashboard applies.
 */
export async function handler(payload = {}) {
  const canReadDocument = createCanReadDocument();
  return withSchemaRetry(() =>
    attentionDigest({
      spaceKey: payload?.spaceKey,
      since: payload?.since ?? null,
      now: new Date(),
      documentRepository: new SqlDocumentRepository(),
      annotationRepository: new SqlAnnotationRepository(),
      configRepository: new SqlConfigRepository(),
      canReadDocument,
    }),
  );
}
