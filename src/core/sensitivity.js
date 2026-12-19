/**
 * Sensitivity from Confluence labels, never from the model.
 *
 * Confidentiality is a security claim, so it has to be traceable to something a person did: a
 * label on the page. A model guess would be an invented fact of the worst kind — one that either
 * hides a page that should be restricted or brands a harmless page as secret — and no amount of
 * prompt discipline makes a guess auditable. Labels are real metadata, and the matched label is
 * carried alongside the level so a reader can go and check it.
 */

/** Most sensitive first. A page carrying two labels gets the higher one. */
export const SENSITIVITY_LEVELS = Object.freeze(['pii', 'confidential', 'legal', 'draft']);

/**
 * The vocabulary we recognise. Deliberately small: a label nobody agreed on is ignored rather
 * than pattern-matched, because "internal", "important" or "tps-report" carry no promise about
 * who may read the page. Aliases cover the common synonyms teams actually use.
 */
const LABEL_TO_LEVEL = Object.freeze({
  pii: 'pii',
  'personal-data': 'pii',
  confidential: 'confidential',
  legal: 'legal',
  privileged: 'legal',
  draft: 'draft',
});

const LEVEL_RANK = new Map(SENSITIVITY_LEVELS.map((level, index) => [level, index]));

/** `global:confidential` and `confidential` mean the same thing to a reader. */
function normalize(label) {
  return String(label ?? '')
    .trim()
    .toLowerCase()
    .replace(/^(global|my):/, '');
}

/**
 * @param {string[]} labels label names as Confluence reports them
 * @returns {{level: string, label: string} | null} null when no recognised label is present
 */
export function sensitivityFromLabels(labels = []) {
  if (!Array.isArray(labels)) return null;

  let best = null;
  for (const raw of labels) {
    const name = normalize(raw);
    const level = LABEL_TO_LEVEL[name];
    if (!level) continue;

    const rank = LEVEL_RANK.get(level);
    if (!best || rank < LEVEL_RANK.get(best.level) || (rank === LEVEL_RANK.get(best.level) && name < best.label)) {
      best = { level, label: name };
    }
  }

  return best;
}
