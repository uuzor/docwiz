import { buildAnnotationView } from '../annotation-view.js';

/**
 * The macro's read path. On a fresh installation the tables do not exist yet — DDL runs in the
 * analysis consumer, not at install — so a missing table is the normal "not analyzed yet" state,
 * not an error worth showing a reader.
 */
export async function readAnnotationView({ documentId, documentRepository, annotationRepository }) {
  if (!documentId) return buildAnnotationView({});

  try {
    const document = await documentRepository.findById(documentId);
    if (!document) return buildAnnotationView({});

    return buildAnnotationView({ document, annotations: await annotationRepository.listByDocument(documentId) });
  } catch (error) {
    if (isSchemaMissingError(error)) return buildAnnotationView({});
    throw error;
  }
}

export function isSchemaMissingError(error) {
  return error?.code === 'ER_NO_SUCH_TABLE' || /table .*doesn'?t exist|no such table/i.test(error?.message ?? '');
}
