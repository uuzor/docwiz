/**
 * Reduces a Confluence product event to the facts the pipeline acts on. Pure, so the rules about
 * which events deserve a model call are tested without a Forge runtime.
 *
 * The payload already carries the version, the space and the event instant, so nothing here
 * needs the Confluence API. That is what makes the duplicate check free.
 */

const ACTIONABLE_EVENTS = new Set(['avi:confluence:created:page', 'avi:confluence:updated:page']);

export function parsePageEvent(event) {
  const body = event?.body ?? event ?? {};
  const eventType = String(body.eventType ?? '');

  if (!ACTIONABLE_EVENTS.has(eventType)) return skip('not_a_page_write', { eventType });

  // The manifest filter already drops self-generated events; this is the second line of defence
  // for the case where the filter is misconfigured.
  if (body.selfGenerated === true) return skip('self_generated', { eventType });

  const content = body.content;
  if (!content) return skip('malformed', { eventType });

  // Drafts, archived pages and trashed pages are not worth a model call. Trashed pages are
  // deliberately out of scope: subscribing to them would require write:confluence-content.
  if (content.status !== 'current') return skip('not_current', { eventType, status: content.status ?? null });

  const documentId = String(content.id ?? '');
  const versionNumber = Number(content.version?.number);
  if (!documentId || !Number.isInteger(versionNumber) || versionNumber < 1) {
    return skip('malformed', { eventType });
  }

  // `eventCreatedDate` is the analysis instant. It is stable across Forge retries, so a retried
  // job rewrites the same events instead of inventing a second timeline.
  const at = new Date(body.eventCreatedDate ?? '');
  if (Number.isNaN(at.getTime())) return skip('no_timestamp', { eventType });

  return {
    ok: true,
    documentId,
    versionNumber,
    spaceKey: content.space?.key ? String(content.space.key) : null,
    spaceId: content.space?.id === undefined || content.space?.id === null ? null : String(content.space.id),
    title: content.title ?? null,
    at,
    requestedBy: body.atlassianId ? String(body.atlassianId) : null,
    eventType,
  };
}

function skip(reason, details = {}) {
  return { ok: false, reason, ...details };
}
