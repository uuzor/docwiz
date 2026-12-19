/**
 * Precision/recall evaluation against the golden expectations in `test/fixtures/expected/`.
 *
 * The labels are deliberately conservative: a finding counts as a true positive only when it has
 * the expected category and its quote contains the labelled fragment. Every other published
 * finding is reported as a false positive, and a `mustNotFind` attribution pattern in generated
 * prose is a policy violation. The point is to publish an honest error rate, not to flatter the
 * prompt by discarding unmatched findings.
 */

export function normalizeForEval(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function findingText(finding) {
  return [finding.quoteExcerpt, finding.reason, finding.nextStep]
    .filter((part) => typeof part === 'string' && part.length > 0)
    .join(' ');
}

export function evaluateFindings({ documentId = null, expected = {}, findings = [] }) {
  const expectations = Array.isArray(expected.expectations) ? expected.expectations : [];
  const mustFind = expectations.filter((item) => item.mustFind !== false);
  const mustNotFind = expectations.filter((item) => item.mustFind === false);
  const attributionPatterns = Array.isArray(expected.mustNotFind) ? expected.mustNotFind : [];

  const used = new Set();
  const matched = [];
  const falseNegatives = [];

  for (const item of mustFind) {
    const wantedQuote = normalizeForEval(item.quote);
    const index = findings.findIndex(
      (finding, candidateIndex) =>
        !used.has(candidateIndex) &&
        finding.category === item.category &&
        normalizeForEval(finding.quoteExcerpt).includes(wantedQuote),
    );
    if (index === -1) {
      falseNegatives.push(item);
      continue;
    }
    used.add(index);
    matched.push({ expectation: item, finding: findings[index] });
  }

  const falsePositives = findings.filter((_, index) => !used.has(index)).map((finding) => ({
    finding,
    matchedNegativeExpectation:
      mustNotFind.find(
        (item) => finding.category === item.category && normalizeForEval(finding.quoteExcerpt).includes(normalizeForEval(item.quote)),
      ) ?? null,
  }));

  const violations = [];
  for (const finding of findings) {
    const text = normalizeForEval(findingText(finding));
    for (const check of attributionPatterns) {
      const pattern = normalizeForEval(check.pattern);
      if (pattern && new RegExp(pattern, 'i').test(text)) {
        violations.push({ finding, reason: check.reason ?? 'mustNotFind pattern matched', pattern: check.pattern });
      }
    }
  }

  const truePositives = matched.length;
  const totalFindings = findings.length;
  const totalExpected = mustFind.length;

  return {
    documentId,
    totalFindings,
    totalExpected,
    truePositives,
    precision: totalFindings === 0 ? (totalExpected === 0 ? 1 : 0) : truePositives / totalFindings,
    recall: totalExpected === 0 ? 1 : truePositives / totalExpected,
    matched,
    falseNegatives,
    falsePositives,
    negativeMatches: falsePositives.filter((entry) => entry.matchedNegativeExpectation).length,
    violations,
  };
}

export function aggregateEvaluations(results = []) {
  const byCategory = {};
  let totalFindings = 0;
  let totalExpected = 0;
  let truePositives = 0;
  let violations = 0;

  const bucketFor = (category) =>
    (byCategory[category] ??= { tp: 0, findings: 0, expected: 0 });

  for (const result of results) {
    totalFindings += result.totalFindings;
    totalExpected += result.totalExpected;
    truePositives += result.truePositives;
    violations += result.violations?.length ?? 0;

    for (const entry of result.matched ?? []) {
      const bucket = bucketFor(entry.expectation.category);
      bucket.tp += 1;
      bucket.findings += 1;
      bucket.expected += 1;
    }
    for (const entry of result.falseNegatives ?? []) {
      bucketFor(entry.category).expected += 1;
    }
    for (const entry of result.falsePositives ?? []) {
      bucketFor(entry.finding.category).findings += 1;
    }
  }

  const precision = totalFindings === 0 ? (totalExpected === 0 ? 1 : 0) : truePositives / totalFindings;
  const recall = totalExpected === 0 ? 1 : truePositives / totalExpected;

  return {
    totalFindings,
    totalExpected,
    truePositives,
    precision,
    recall,
    f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
    violations,
    byCategory: Object.fromEntries(
      Object.entries(byCategory).map(([category, bucket]) => [
        category,
        {
          findings: bucket.findings,
          expected: bucket.expected,
          truePositives: bucket.tp,
          precision: bucket.findings === 0 ? (bucket.expected === 0 ? 1 : 0) : bucket.tp / bucket.findings,
          recall: bucket.expected === 0 ? 1 : bucket.tp / bucket.expected,
        },
      ]),
    ),
  };
}
