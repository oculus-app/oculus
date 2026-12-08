/** One run at a time: a call while one runs queues one more after it, so two
 *  never write `calendar_exports` at once. `whilePaused` waits out the run in
 *  flight and starts none until its step is done (turning export off); a run
 *  asked for meanwhile, or still owed when it paused, starts right after. */
export interface RunQueue {
  sync(): Promise<void>;
  whilePaused<T>(step: () => Promise<T>): Promise<T>;
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function deferred(): Deferred {
  const d = {} as Deferred;
  d.promise = new Promise<void>((resolve, reject) => Object.assign(d, { resolve, reject }));
  return d;
}

export function runQueue(run: () => Promise<void>): RunQueue {
  let running: Promise<void> | null = null;
  let again = false;
  let paused = 0;
  /** What a call during a pause waits on: the run after the pause. */
  let afterPause: Deferred | null = null;

  const sync = (): Promise<void> => {
    if (paused > 0) {
      again = true;
      afterPause ??= deferred();
      return afterPause.promise;
    }
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      // A run asked for during a failed one still happens; the last run's
      // error is the one raised.
      let failure: { error: unknown } | null = null;
      try {
        do {
          again = false;
          try {
            await run();
            failure = null;
          } catch (error) {
            failure = { error };
          }
        } while (again && paused === 0);
      } finally {
        running = null;
      }
      if (failure) throw failure.error;
    })();
    return running;
  };

  const resume = () => {
    const waiting = afterPause;
    afterPause = null;
    if (!again) return waiting?.resolve();
    sync().then(
      () => waiting?.resolve(),
      (error) => (waiting ? waiting.reject(error) : console.error("calendar export failed", error)),
    );
  };

  const whilePaused = async <T>(step: () => Promise<T>): Promise<T> => {
    paused++;
    try {
      await running?.catch(() => {});
      return await step();
    } finally {
      paused--;
      if (paused === 0) resume();
    }
  };

  return { sync, whilePaused };
}
