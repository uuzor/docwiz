/**
 * Corpus rule: every space where the app is installed, minus an explicit exclude list. The list
 * lives in `app_config` so an admin can narrow the corpus without a redeploy.
 *
 * Exclusion applies to automatic analysis only. A user who clicks Analyze in the macro asked for
 * that page directly, so the manual path ignores this list.
 */
export const EXCLUDED_SPACES_KEY = 'excluded_spaces';

export function parseExcludedSpaces(value) {
  if (!value) return [];

  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => String(entry).trim())
      .filter((entry) => entry.length > 0);
  } catch {
    // A malformed list must not silently stop analysis everywhere: fail open, log elsewhere.
    return [];
  }
}

export function isSpaceExcluded(spaceKey, excludedSpaces = []) {
  if (!spaceKey) return false;
  const wanted = String(spaceKey).toLowerCase();
  return excludedSpaces.some((entry) => entry.toLowerCase() === wanted);
}
