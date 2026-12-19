/**
 * Which findings get to interrupt a reader.
 *
 * The complaint that started this project was twelve findings on six sentences. Calibration cut
 * the model's tail, but a page can still carry up to `MAX_FINDINGS_PER_PAGE` defensible findings,
 * and a list that opens unfiltered reads as noise however true each row is. So both surfaces open
 * on critical and high, count the rest, and say how many are hidden.
 */
export const HIGH_SIGNAL_PRIORITIES = Object.freeze(['critical', 'high']);

export function isHighSignal(finding) {
  return HIGH_SIGNAL_PRIORITIES.includes(finding?.priority);
}

/**
 * Splits findings into what the default view shows and what it only counts.
 *
 * `filtered` means the reader chose filters: their choice wins, because dropping rows someone
 * explicitly asked for is the same bug as hiding noise without saying so. `showAll` is the reader
 * asking for the rest. When nothing is high-signal the view falls back to every row — an empty
 * table would read as "nothing found" when something was, and that is the more expensive lie.
 */
export function attentionView(findings = [], { showAll = false, filtered = false } = {}) {
  const rows = Array.isArray(findings) ? findings : [];
  if (showAll || filtered) return { shown: rows, hidden: [], fallback: false };

  const shown = rows.filter(isHighSignal);
  if (shown.length === 0) return { shown: rows, hidden: [], fallback: rows.length > 0 };

  return { shown, hidden: rows.filter((finding) => !isHighSignal(finding)), fallback: false };
}
