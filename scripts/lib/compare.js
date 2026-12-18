/**
 * Compares two analysis runs. Counts alone say nothing about quality: two runs that each return
 * nine items can agree on none of them, and two that return three can agree on all.
 */
export function compareAnnotationSets(a, b) {
  const keyOf = (annotation) => `${annotation.category}:${annotation.quoteHash}`;

  const setA = new Set(a.annotations.map(keyOf));
  const setB = new Set(b.annotations.map(keyOf));
  const shared = [...setA].filter((key) => setB.has(key));
  const union = new Set([...setA, ...setB]);

  return {
    keptA: setA.size,
    keptB: setB.size,
    shared: shared.length,
    jaccard: union.size === 0 ? 1 : shared.length / union.size,
    onlyA: [...setA].filter((key) => !setB.has(key)),
    onlyB: [...setB].filter((key) => !setA.has(key)),
  };
}
