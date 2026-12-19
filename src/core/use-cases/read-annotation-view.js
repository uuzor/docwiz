import { buildAnnotationView, restrictedAnnotationView } from '../annotation-view.js';
import { isSchemaMissingError } from '../schema-error.js';
import { resolveVerdicts } from '../verdicts.js';

export { isSchemaMissingError };

/**
 * The macro's read path — and the get-page-findings action's — so both apply the same rules.
 *
 * Access is checked before any row is read: the app analyses pages as the app identity, so
 * its store may hold findings for a page this reader cannot open. A failed or false check
 * returns a restricted view carrying no document data. On a fresh installation the tables do
 * not exist yet — DDL runs in the analysis consumer, not at install — so a missing table is
 * the normal "not analyzed yet" state, not an error worth showing a reader.
 */
export async function readAnnotationView({
  documentId,
  documentRepository,
  annotationRepository,
  canReadDocument,
}) {
  if (!documentId) return buildAnnotationView({});
  if (typeof canReadDocument !== 'function') {
    throw new TypeError('readAnnotationView needs canReadDocument: a read path must be authorised');
  }

  let allowed = false;
  try {
    allowed = Boolean(await canReadDocument(documentId));
  } catch {
    allowed = false;
  }
  if (!allowed) return restrictedAnnotationView();

  try {
    const document = await documentRepository.findById(documentId);
    if (!document) return buildAnnotationView({});

    const annotations = await annotationRepository.listByDocument(documentId);

    // Only annotations the view actually shows are worth an events lookup.
    const shown = buildAnnotationView({ document, annotations });
    const verdicts = await resolveVerdicts(shown.annotations, annotationRepository);
    let links = [];
    if (shown.annotations.length > 0 && typeof annotationRepository.listLinksForAnnotations === 'function') {
      links = await annotationRepository.listLinksForAnnotations(shown.annotations.map((annotation) => annotation.id));
    }

    return buildAnnotationView({ document, annotations, verdicts, links });
  } catch (error) {
    if (isSchemaMissingError(error)) return buildAnnotationView({});
    throw error;
  }
}
