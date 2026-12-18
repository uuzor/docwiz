import { migrationRunner } from '@forge/sql';

import { MIGRATIONS } from './ddl.js';

/**
 * Applies every pending DDL operation. Forge records which operation names have run for each
 * installation in its own `__migrations` table, so this is safe to call on every install,
 * upgrade, first analysis and scheduled sweep.
 *
 * `migrationRunner` is a named export; the package's default export is the SQL client, which has
 * no `enqueue`. Getting that wrong fails at runtime only, which is why it is covered by a test.
 * Call sites: the analysis consumer, the page-event trigger and the reconcile sweep.
 */
export async function migrate() {
  for (const [operationName, ddl] of MIGRATIONS) {
    migrationRunner.enqueue(operationName, ddl);
  }

  const applied = await migrationRunner.run();

  return { requested: MIGRATIONS.map(([operationName]) => operationName), applied };
}
