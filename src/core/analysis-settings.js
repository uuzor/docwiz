import { DAILY_TOKEN_BUDGET_KEY } from './budget.js';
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

/**
 * Space keys are case-insensitive everywhere else in the corpus rules, so the scoped key
 * normalises rather than depending on the writer and the reader agreeing on case —
 * a settings page writing `…:SOLENYM` must not miss a page read as `solenym`.
 */
export function spaceScopedKey(key, spaceKey) {
  const scoped = spaceKey ? String(spaceKey).trim().toLowerCase() : '';
  return scoped ? `${key}:${scoped}` : key;
}

export async function readAnalysisSettings({ configRepository = null, spaceKey = null } = {}) {
  if (!configRepository) {
    return { confidenceFloor: CONFIDENCE_FLOOR, maxFindings: MAX_FINDINGS_PER_PAGE };
  }

  return {
    confidenceFloor:
      validConfidenceFloor(await readScoped(configRepository, CONFIDENCE_FLOOR_KEY, spaceKey, validConfidenceFloor)) ??
      CONFIDENCE_FLOOR,
    maxFindings:
      validMaxFindings(await readScoped(configRepository, MAX_FINDINGS_KEY, spaceKey, validMaxFindings)) ??
      MAX_FINDINGS_PER_PAGE,
  };
}

/**
 * The configured daily token budget for a space, or null when none is configured.
 * Null is deliberately not a number: it means "do not gate" (see core/budget.js),
 * whereas 0 is a configured budget that stops all automatic analysis. The admin
 * surface writes these keys; until it exists they are set in app_config directly,
 * exactly like the excluded-spaces list before it.
 */
export async function readDailyTokenBudget({ configRepository = null, spaceKey = null } = {}) {
  if (!configRepository) return null;
  return validDailyTokenBudget(
    await readScoped(configRepository, DAILY_TOKEN_BUDGET_KEY, spaceKey, validDailyTokenBudget),
  );
}

export function parseDailyTokenBudget(value) {
  return validDailyTokenBudget(value);
}

export function parseConfidenceFloor(value) {
  return validConfidenceFloor(value) ?? CONFIDENCE_FLOOR;
}

export function parseMaxFindings(value) {
  return validMaxFindings(value) ?? MAX_FINDINGS_PER_PAGE;
}

/** The numeric value, or null when the stored value cannot be used. Null is what lets a
 *  malformed per-space override fall through to the global key instead of the constant. */
function validConfidenceFloor(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return null;
  return parsed;
}

function validDailyTokenBudget(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}

function validMaxFindings(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return parsed;
}

async function readScoped(configRepository, key, spaceKey, isValid) {
  const scoped = await configRepository.get(spaceScopedKey(key, spaceKey));
  if (isValid(scoped) !== null) return scoped;
  return configRepository.get(key);
}
