/**
 * Forge SQL rejects a placeholder in LIMIT ("Incorrect arguments to LIMIT"), so the bound has to
 * be part of the statement text. Only a clamped integer is ever interpolated, so no caller input
 * reaches the query, and a float, NaN or a negative value cannot produce invalid SQL.
 */
export function limitClause(limit, { fallback, max }) {
  const requested = Math.trunc(Number(limit));
  const bounded = Number.isFinite(requested) && requested > 0 ? Math.min(requested, max) : fallback;

  return `LIMIT ${bounded}`;
}
