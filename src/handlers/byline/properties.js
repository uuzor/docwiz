import { bylineProperties } from '../../core/byline.js';
import { readAnnotationView } from '../../core/use-cases/read-annotation-view.js';
import { createCanReadDocument } from '../../infrastructure/authorization/confluence-authorization.js';
import { SqlAnnotationRepository } from '../../infrastructure/storage/sql/repositories/annotation-repository.js';
import { SqlDocumentRepository } from '../../infrastructure/storage/sql/repositories/document-repository.js';

/**
 * dynamicProperties handler for `confluence:contentBylineItem`: returns the byline title and
 * tooltip for one page. It reads the same permission-checked view as the macro, so a page the
 * reader cannot open shows only "docwiz" with no count. Short SQL read only; never calls a model.
 *
 * The Forge contract passes (payload, context); the page id is payload.extension.content.id.
 */
export async function handler(payload = {}, _context = {}) {
  const canReadDocument = createCanReadDocument();
  const documentId = String(payload?.extension?.content?.id ?? '').trim();
  if (!documentId) return { title: 'docwiz' };

  try {
    const view = await readAnnotationView({
      documentId,
      documentRepository: new SqlDocumentRepository(),
      annotationRepository: new SqlAnnotationRepository(),
      canReadDocument,
    });
    return bylineProperties(view);
  } catch (error) {
    // A byline label must never break the page render; degrade to the static app name.
    console.error(`docwiz byline properties failed: ${error?.message ?? error}`);
    return { title: 'docwiz' };
  }
}
