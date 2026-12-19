import { assertInstant } from '../instant.js';

/**
 * Queues one space for a crawl. The settings screen's "Index this space" button is a
 * resolver with a 25-second ceiling and cannot run a crawl itself, so it pushes here and
 * the `crawl` consumer (900 s) does the work. The crawl's own claim token still guards
 * against a manual start colliding with the daily sweep or another click; a duplicate
 * queue message is therefore harmless, not an error.
 */
export async function enqueueCrawl({ spaceKey, queue, now, requestedBy = null }) {
  if (!spaceKey) throw new TypeError('enqueueCrawl needs a spaceKey');
  assertInstant(now, 'enqueueCrawl now');

  await queue.push({
    body: {
      spaceKey: String(spaceKey),
      requestedAt: now.toISOString(),
      requestedBy: requestedBy ? String(requestedBy) : null,
    },
  });

  return { queued: true, spaceKey: String(spaceKey) };
}
