import { searchFindings } from '../../core/use-cases/search-findings.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';
import { withSchemaRetry } from '../../infrastructure/storage/sql/schema-retry.js';

/**
 * Rovo action / MCP tool: findings across one space, optionally filtered by category or
 * priority and capped by limit. Reads SQL only — never calls the model and never fetches
 * page bodies. Excluded spaces are answered with an empty result, not an error.
 */
export async function handler(payload = {}) {
  const canReadDocument = createCanReadDocument();
  return withSchemaRetry(() =>
    searchFindings({
      spaceKey: payload?.spaceKey,
      category: payload?.category ?? null,
      priority: payload?.priority ?? null,
      limit: payload?.limit ?? null,
      annotationRepository: new SqlAnnotationRepository(),
      configRepository: new SqlConfigRepository(),
      canReadDocument,
    }),
  );
}
