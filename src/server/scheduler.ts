export interface AutoSweepConditions {
  enabled: boolean;
  killSwitch: boolean;
  today: string;
  lastRun: string | null;
}

/**
 * The agent wakes once per date. A kill switch pauses it, and the date marker
 * keeps restarts and clock re-reads from double-running the same day.
 */
export function dueForAutoSweep(c: AutoSweepConditions): boolean {
  if (!c.enabled || c.killSwitch) return false;
  return c.lastRun !== c.today;
}

/**
 * First tick shortly after boot (so a restarted server still runs the day),
 * then periodically — the injected clock can move without a process restart.
 * Used by both the daily sweep and the inbox watcher.
 */
export function startLoop(tick: () => Promise<void>, everyMs = 300_000, bootMs = 1500): () => void {
  let running = false;
  const run = (): void => {
    if (running) return;
    running = true;
    Promise.resolve()
      .then(tick)
      .catch((err) => console.error('auto sweep failed:', (err as Error).message))
      .finally(() => {
        running = false;
      });
  };
  const boot = setTimeout(run, bootMs);
  const timer = setInterval(run, everyMs);
  boot.unref();
  timer.unref();
  return () => {
    clearTimeout(boot);
    clearInterval(timer);
  };
}
