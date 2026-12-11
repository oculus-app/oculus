export interface ReloadTimers {
  now: () => number;
  set: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clear: (id: ReturnType<typeof setTimeout>) => void;
}

export interface ReloadScheduleOptions {
  /** Minimum interval between runs when `leading` is true, or trailing settle
   *  delay when `leading` is false. */
  intervalMs: number;
  /** Run immediately when idle instead of waiting for a burst to settle. */
  leading?: boolean;
  /** Cap how long a continuous burst can defer a run when `leading` is false. */
  maxWaitMs?: number;
  timers?: ReloadTimers;
}

export interface ReloadScheduler {
  /** Request a reload; coalesces bursts and never overlaps an in-flight run. */
  trigger: () => void;
  /** Cancel any pending timer or queued rerun; subsequent triggers are ignored. */
  cancel: () => void;
}

const DEFAULT_TIMERS: ReloadTimers = {
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id),
};

/**
 * Schedules reloads under bursts of events with no overlapping in-flight runs.
 * With `leading: true` (default): fires immediately when idle, at most once per
 * `intervalMs`, and guarantees a trailing run after the last event.
 * With `leading: false`: debounces by `intervalMs`, bounded by `maxWaitMs`.
 */
export function createReloadScheduler(
  run: () => Promise<unknown> | void,
  options: ReloadScheduleOptions,
): ReloadScheduler {
  const { intervalMs, leading = true, maxWaitMs } = options;
  const clock = options.timers ?? DEFAULT_TIMERS;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let pending = false;
  let cancelled = false;
  let activeRun = 0;
  let lastRunAt: number | null = null;
  let pendingSince: number | null = null;
  let lastTriggerAt: number | null = null;

  const clearTimer = () => {
    if (timer != null) {
      clock.clear(timer);
      timer = null;
    }
  };

  const finish = () => {
    inFlight = false;
    if (cancelled || !pending) return;
    schedule();
  };

  const start = () => {
    if (cancelled || inFlight) return;
    clearTimer();
    pending = false;
    pendingSince = null;
    lastTriggerAt = null;
    lastRunAt = clock.now();
    inFlight = true;
    const runId = ++activeRun;
    let result: Promise<unknown> | void;
    try {
      result = run();
    } catch {
      if (runId === activeRun) finish();
      return;
    }
    if (result != null && typeof (result as PromiseLike<unknown>).then === "function") {
      void Promise.resolve(result).then(
        () => { if (runId === activeRun) finish(); },
        () => { if (runId === activeRun) finish(); },
      );
    } else if (runId === activeRun) {
      finish();
    }
  };

  const schedule = () => {
    if (cancelled || inFlight || !pending) return;
    const now = clock.now();
    let delay: number;
    if (leading) {
      delay = lastRunAt == null ? 0 : Math.max(0, lastRunAt + intervalMs - now);
    } else {
      const settleAt = (lastTriggerAt ?? now) + intervalMs;
      const capAt = maxWaitMs != null && pendingSince != null ? pendingSince + maxWaitMs : Infinity;
      delay = Math.max(0, Math.min(settleAt, capAt) - now);
    }
    if (delay === 0) {
      start();
      return;
    }
    clearTimer();
    timer = clock.set(() => {
      timer = null;
      start();
    }, delay);
  };

  const trigger = () => {
    if (cancelled) return;
    const now = clock.now();
    if (!pending) {
      pending = true;
      pendingSince = now;
    }
    lastTriggerAt = now;
    if (inFlight) return;
    if (leading && timer != null) return;
    schedule();
  };

  const cancel = () => {
    cancelled = true;
    activeRun++;
    inFlight = false;
    pending = false;
    pendingSince = null;
    lastTriggerAt = null;
    clearTimer();
  };

  return { trigger, cancel };
}
