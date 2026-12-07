/** One run at a time: a call while one runs queues one more after it, so two
 *  never write `calendar_exports` at once. `whilePaused` waits out the run in
 *  flight and starts none until its step is done (turning export off). */
export interface RunQueue {
  sync(): Promise<void>;
  whilePaused<T>(step: () => Promise<T>): Promise<T>;
}

export function runQueue(run: () => Promise<void>): RunQueue {
  let running: Promise<void> | null = null;
  let again = false;
  let paused = 0;

  const sync = (): Promise<void> => {
    if (paused > 0) return Promise.resolve();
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

  const whilePaused = async <T>(step: () => Promise<T>): Promise<T> => {
    paused++;
    try {
      await running?.catch(() => {});
      return await step();
    } finally {
      paused--;
    }
  };

  return { sync, whilePaused };
}
