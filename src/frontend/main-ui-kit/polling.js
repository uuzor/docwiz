/**
 * Polling decision for a just-started crawl.
 *
 * The crawl consumer needs a moment to claim the space, so a screen that treats the first
 * "not indexing" poll as "finished" stops watching before the run has even begun. A space is
 * active when the row state is `indexing` or its last run state is `running`. Until that has
 * been observed once, a watching space is given `graceTicks` polls; once it has been seen
 * active, the first non-active poll settles it.
 */
export function pollOutcome({ progress, wasStarted = false, ticks = 0, graceTicks = 5 } = {}) {
  const active = progress?.state === 'indexing' || progress?.lastRunState === 'running';
  const started = wasStarted || active;
  const settled = started ? !active : ticks >= graceTicks;
  return { active, started, settled };
}
