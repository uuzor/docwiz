import { migrate } from '../../infrastructure/storage/sql/migrate.js';

/**
 * Consumer for the `schema` queue. Runs DDL outside the install handler so it gets the
 * 900 s budget and does not race the eventual consistency of app permissions.
 */
export async function handler(event) {
  const startedAt = Date.now();
  try {
    const { requested, applied } = await migrate();
    console.log(
      JSON.stringify({
        component: 'schema-migration',
        correlationId: event?.jobId ?? null,
        requested: requested.length,
        applied,
        durationMs: Date.now() - startedAt,
      }),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        component: 'schema-migration',
        correlationId: event?.jobId ?? null,
        error: error.message,
        durationMs: Date.now() - startedAt,
      }),
    );
    throw error;
  }
}
