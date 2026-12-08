import { useEffect, useMemo, useState } from "react";
import {
  currentWindows,
  getHarnessRateLimits,
  harnessRefreshRateLimits,
  nextReset,
  type Provider,
  type RateWindow,
} from "@/lib/harness";
import { useHarnessStore } from "@/stores/chat/harnessStore";

const NONE: RateWindow[] = [];

/** How often an open composer re-reads its agent's windows. A turn reports
 *  them too; this covers the time between turns and usage made elsewhere. */
const POLL_MS = 2 * 60_000;
/** A focus or a new composer within this of the last read reuses it. */
const MIN_GAP_MS = 30_000;

/** One poller per agent, however many composers show it. */
const pollers = new Map<Provider, { users: number; last: number; timer: ReturnType<typeof setInterval> }>();

function refresh(provider: Provider, force = false) {
  const p = pollers.get(provider);
  if (!p || document.hidden) return;
  const now = Date.now();
  if (!force && now - p.last < MIN_GAP_MS) return;
  p.last = now;
  void harnessRefreshRateLimits(provider).catch(() => {});
}

function subscribe(provider: Provider) {
  let p = pollers.get(provider);
  if (!p) {
    p = { users: 0, last: 0, timer: setInterval(() => refresh(provider, true), POLL_MS) };
    pollers.set(provider, p);
  }
  p.users++;
  refresh(provider);
  return () => {
    const q = pollers.get(provider);
    if (!q || --q.users > 0) return;
    clearInterval(q.timer);
    pollers.delete(provider);
  };
}

function onWake() {
  for (const provider of pollers.keys()) refresh(provider);
}
window.addEventListener("focus", onWake);
document.addEventListener("visibilitychange", onWake);

/**
 * An agent's plan windows for `UsageMeter`: the stored reading at once, then
 * re-read while a composer shows it — on mount, every few minutes, on window
 * focus and when a window resets. A window past its reset reads 0% until the
 * re-read lands. opencode reports none.
 */
export function useRateLimits(provider: Provider): RateWindow[] {
  const windows = useHarnessStore((s) => s.rateLimits[provider]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (windows) return;
    getHarnessRateLimits(provider).then((w) => {
      if (w.length) useHarnessStore.setState((s) => ({ rateLimits: { ...s.rateLimits, [provider]: w } }));
    });
  }, [provider, windows]);

  useEffect(() => (provider === "opencode" ? undefined : subscribe(provider)), [provider]);

  useEffect(() => {
    const at = nextReset(windows ?? NONE, Date.now());
    if (at === null) return;
    const id = setTimeout(
      () => {
        setNow(Date.now());
        refresh(provider, true);
      },
      Math.min(at - Date.now() + 1000, 2 ** 31 - 1),
    );
    return () => clearTimeout(id);
  }, [provider, windows, now]);

  return useMemo(() => (windows ? currentWindows(windows, now) : NONE), [windows, now]);
}
