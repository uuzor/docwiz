import migrationRunner from '@forge/sql';

import { MIGRATIONS } from './ddl.js';

/**
 * Applies every pending DDL operation. Forge records which operation names have run for each
 * installation, so this is safe to call on every install, upgrade and scheduled sweep.
 * Call sites: the install trigger (via the schema queue) and the reconcile sweep.
 */
export async function migrate() {
  const runner = MIGRATIONS.reduce(
    (chain, [operationName, ddl]) => chain.enqueue(operationName, ddl),
    migrationRunner,
  );

  const applied = await runner.run();

  return { requested: MIGRATIONS.map(([operationName]) => operationName), applied };
}
