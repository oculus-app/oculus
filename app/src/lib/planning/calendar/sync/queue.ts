/** What a calendar sync covers: calendar links, the Mac's Calendar (its
 *  imported calendars, then the export), or both. */
export type CalendarSyncScope = "all" | "mac" | "links";

/** The narrowest scope covering both; null is no scope. */
export function mergeScopes(a: CalendarSyncScope | null, b: CalendarSyncScope | null): CalendarSyncScope | null {
  if (a == null || a === b) return b;
  if (b == null) return a;
  return "all";
}

export interface ScopeQueue {
  /** Runs `scope` now, or once after the run in flight; resolves with that
   *  run's failures. `auto` marks a call the automatic triggers made. */
  request(scope: CalendarSyncScope, auto?: boolean): Promise<string[]>;
}

interface Queued {
  manual: CalendarSyncScope | null;
  auto: CalendarSyncScope | null;
  promise: Promise<string[]>;
  resolve: (failures: string[]) => void;
  reject: (error: unknown) => void;
}

function queuedRun(): Queued {
  const q = { manual: null, auto: null } as Queued;
  q.promise = new Promise<string[]>((resolve, reject) => Object.assign(q, { resolve, reject }));
  return q;
}

/**
 * One run at a time. Calls during a run queue one more after it, covering
 * every scope they asked for (`links` and `mac` queued together run `all`).
 * What only the automatic triggers queued is dropped if `autoAllowed` says
 * no by the time it would start, so turning the switch off starts nothing new.
 */
export function scopeQueue(
  run: (scope: CalendarSyncScope) => Promise<string[]>,
  opts: { busy?: (busy: boolean) => void; autoAllowed?: () => boolean } = {},
): ScopeQueue {
  let running = false;
  let queued: Queued | null = null;

  const start = (scope: CalendarSyncScope): Promise<string[]> => {
    running = true;
    return run(scope).finally(next);
  };

  function next() {
    running = false;
    const q = queued;
    queued = null;
    const scope = q && mergeScopes(q.manual, opts.autoAllowed?.() === false ? null : q.auto);
    if (!q || !scope) {
      q?.resolve([]);
      opts.busy?.(false);
      return;
    }
    start(scope).then(q.resolve, q.reject);
  }

  return {
    request(scope, auto = false) {
      if (!running) {
        opts.busy?.(true);
        return start(scope);
      }
      queued ??= queuedRun();
      if (auto) queued.auto = mergeScopes(queued.auto, scope);
      else queued.manual = mergeScopes(queued.manual, scope);
      return queued.promise;
    },
  };
}
