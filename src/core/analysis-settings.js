import { CONFIDENCE_FLOOR, MAX_FINDINGS_PER_PAGE } from './calibrate.js';

/**
 * Calibration thresholds live in `app_config` so they can be tuned against a real space without a
 * deploy — the whole point of W13 is that the right numbers are discovered by looking at output,
 * not by guessing before the first crawl.
 *
 * A space can override the global default with a suffixed key, because a policy space and a
 * marketing space do not deserve the same threshold. Invalid values fall back to the default:
 * a bad setting must never stop analysis everywhere.
 */

export const CONFIDENCE_FLOOR_KEY = 'analysis.confidence_floor';
export const MAX_FINDINGS_KEY = 'analysis.max_findings_per_page';

export function spaceScopedKey(key, spaceKey) {
  return spaceKey ? `${key}:${spaceKey}` : key;
}

export async function readAnalysisSettings({ configRepository = null, spaceKey = null } = {}) {
  if (!configRepository) {
    return { confidenceFloor: CONFIDENCE_FLOOR, maxFindings: MAX_FINDINGS_PER_PAGE };
  }

  return {
    confidenceFloor: parseConfidenceFloor(await readScoped(configRepository, CONFIDENCE_FLOOR_KEY, spaceKey)),
    maxFindings: parseMaxFindings(await readScoped(configRepository, MAX_FINDINGS_KEY, spaceKey)),
  };
}

export function parseConfidenceFloor(value) {
  const parsed = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(parsed)) return CONFIDENCE_FLOOR;
  if (parsed < 0 || parsed > 1) return CONFIDENCE_FLOOR;
  return parsed;
}

export function parseMaxFindings(value) {
  const parsed = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isInteger(parsed) || parsed < 1) {
    return MAX_FINDINGS_PER_PAGE;
  }
  return parsed;
}

async function readScoped(configRepository, key, spaceKey) {
  const scoped = await configRepository.get(spaceScopedKey(key, spaceKey));
  if (scoped !== null && scoped !== undefined) return scoped;
  return configRepository.get(key);
}
