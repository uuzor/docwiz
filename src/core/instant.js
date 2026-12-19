/**
 * Instants cross boundaries explicitly. Event ids derive from them, so a caller that lets the
 * clock pick a new value on retry writes a second event for one human action — and a timed-out
 * write may still have committed, which makes that a correctness bug rather than untidiness.
 */
export function assertInstant(value, label) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError(`${label} must be an explicit Date so retries stay idempotent`);
  }
  return value;
}
