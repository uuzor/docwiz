import { recordInstall } from '../../core/use-cases/admin-settings.js';
import { migrate } from '../../infrastructure/storage/sql/migrate.js';
import { SqlConfigRepository } from '../../infrastructure/storage/sql/repositories/config-repository.js';

/**
 * `avi:forge:installed:app`. Records the installer so the first screen can say who turned this on,
 * and stops there: no crawl, no analysis, no queue message. The tables may not exist yet — the
 * install can arrive before any other function has run — so the DDL runs here first.
 */
export async function handler(event = {}) {
  await migrate();

  try {
    const result = await recordInstall({ event, configRepository: new SqlConfigRepository() });
    console.log(JSON.stringify({ component: 'app-installed', ...result }));
    return result;
  } catch (error) {
    // A failed bookkeeping write must not make the install look broken.
    console.error(JSON.stringify({ component: 'app-installed', error: error.message }));
    return { installedBy: null, error: error.message };
  }
}
