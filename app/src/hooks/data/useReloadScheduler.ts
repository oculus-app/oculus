import { useCallback, useEffect, useRef } from "react";
import {
  createReloadScheduler,
  type ReloadScheduleOptions,
  type ReloadScheduler,
} from "@/lib/platform/reloadScheduler";

/**
 * React wrapper over `createReloadScheduler`: reads `run` through a ref so
 * fresh closures never reset the schedule, and cancels pending timers on
 * unmount or when `resetKey` changes.
 */
export function useReloadScheduler(
  run: () => Promise<unknown> | void,
  options: Omit<ReloadScheduleOptions, "timers">,
  resetKey?: unknown,
): () => void {
  const { intervalMs, leading = true, maxWaitMs } = options;
  const runRef = useRef(run);
  runRef.current = run;
  const schedulerRef = useRef<ReloadScheduler | null>(null);

  useEffect(() => {
    const scheduler = createReloadScheduler(() => runRef.current(), {
      intervalMs,
      leading,
      maxWaitMs,
    });
    schedulerRef.current = scheduler;
    return () => {
      scheduler.cancel();
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
    };
  }, [intervalMs, leading, maxWaitMs, resetKey]);

  return useCallback(() => {
    schedulerRef.current?.trigger();
  }, []);
}
