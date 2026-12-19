/** Trim/collapse whitespace and lowercase, for matching a selection against stored quotes. */
export function normaliseForMatch(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Findings whose quote overlaps the text the user selected on the page. Matching both ways
 * covers a selection that is shorter than the quoted sentence and a selection that spans more
 * than the 280-character stored excerpt. Pure and deterministic, so it is unit-tested directly.
 */
export function matchingFindings(annotations = [], selectedText = '') {
  const needle = normaliseForMatch(selectedText);
  if (!needle) return [];

  const matches = [];
  for (const annotation of annotations) {
    const quote = normaliseForMatch(annotation.quoteExcerpt);
    if (!quote) continue;
    // A longer selection often continues past the quoted sentence, adding punctuation or a
    // comma before the next clause; compare against the quote with trailing punctuation off too.
    const bareQuote = quote.replace(/[.!?;:,]+$/u, '').trim();
    if (quote.includes(needle) || needle.includes(quote) || (bareQuote && needle.includes(bareQuote))) {
      matches.push(annotation);
    }
  }
  return matches;
}
