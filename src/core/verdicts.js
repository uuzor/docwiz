import { VERDICT_STATUSES } from './taxonomy.js';

/**
 * Who cast the verdict behind each human status, keyed by annotation id.
 *
 * The latest event of the annotation's own type wins, so re-verifying a finding shows the person
 * who confirmed it last rather than the first. SQL events call the instant `createdAt`, the
 * in-memory repository calls it `at`; both are accepted.
 *
 * Shared by the macro and the search path so a verifier is resolved by one rule everywhere: the
 * dashboard and the page macro must never disagree about who signed off on a finding.
 */
export async function resolveVerdicts(annotations = [], annotationRepository) {
  const verdicts = {};
  if (typeof annotationRepository?.listEvents !== 'function') return verdicts;

  for (const annotation of annotations) {
    if (!VERDICT_STATUSES.includes(annotation.status)) continue;
    const events = await annotationRepository.listEvents(annotation.id);
    const latest = [...events]
      .reverse()
      .find((event) => event.eventType === annotation.status && event.actorAccountId);
    if (latest) {
      verdicts[annotation.id] = { actorAccountId: latest.actorAccountId, at: latest.at ?? latest.createdAt };
    }
  }

  return verdicts;
}
