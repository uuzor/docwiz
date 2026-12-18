import { buildAnnotationView } from '../annotation-view.js';
import { isSchemaMissingError } from '../schema-error.js';
import { VERDICT_STATUSES } from '../taxonomy.js';

export { isSchemaMissingError };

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

    const annotations = await annotationRepository.listByDocument(documentId);

    // Resolve who cast each shown verdict, so the macro can say "verified by X" instead of
    // presenting a bare status. Only annotations the view actually shows, and only human
    // statuses, are worth an events lookup. The verdict behind a status is the latest
    // user event of that type; SQL events call the instant `createdAt`, the in-memory
    // repository calls it `at`, so both are accepted.
    const shown = buildAnnotationView({ document, annotations });
    const verdicts = {};
    if (typeof annotationRepository.listEvents === 'function') {
      for (const annotation of shown.annotations) {
        if (!VERDICT_STATUSES.includes(annotation.status)) continue;
        const events = await annotationRepository.listEvents(annotation.id);
        const latest = [...events]
          .reverse()
          .find((event) => event.eventType === annotation.status && event.actorAccountId);
        if (latest) {
          verdicts[annotation.id] = { actorAccountId: latest.actorAccountId, at: latest.at ?? latest.createdAt };
        }
      }
    }

    return buildAnnotationView({ document, annotations, verdicts });
  } catch (error) {
    if (isSchemaMissingError(error)) return buildAnnotationView({});
    throw error;
  }
}
