import { describe, expect, test } from "bun:test";
import {
  LINKS_EVERY_MS,
  NOTICE_DEBOUNCE_MS,
  NOTICE_GAP_MS,
  startAutoSync,
  type AutoSyncEnv,
} from "@/lib/planning/calendar/sync/triggers";
import type { CalendarSyncScope } from "@/lib/planning/calendar/sync/queue";

const MIN = 60_000;

/** The triggers on a fake clock: `advance` runs due timers in order. */
function rig(opts: { on?: boolean; painted?: boolean } = {}) {
  let now = 1_000_000;
  let next = 1;
  const timers = new Map<number, { at: number; run: () => void; every?: number }>();
  const runs: { at: number; scope: CalendarSyncScope }[] = [];
  const state = { on: opts.on ?? true, linksSyncedAt: null as number | null };
  let paint: (() => void) | null = null;
  const env: AutoSyncEnv = {
    now: () => now,
    setTimeout: (run, ms) => (timers.set(next, { at: now + ms, run }), next++),
    clearTimeout: (t) => void timers.delete(t as number),
    setInterval: (run, ms) => (timers.set(next, { at: now + ms, run, every: ms }), next++),
    clearInterval: (t) => void timers.delete(t as number),
    afterPaint: (start) => {
      paint = start;
    },
    enabled: () => state.on,
    linksSyncedAt: () => state.linksSyncedAt,
    sync: (scope) => runs.push({ at: now, scope }),
  };
  const start = now;
  const triggers = startAutoSync(env);
  if (opts.painted ?? true) paint!();
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, t] = due;
      now = t.at;
      if (t.every) t.at += t.every;
      else timers.delete(id);
      t.run();
    }
    now = end;
  };
  const since = () => runs.map((r) => ({ after: r.at - start, scope: r.scope }));
  return { triggers, state, runs, advance, since, paint: () => paint!(), timers };
}

describe("launch", () => {
  test("syncs everything once, after the first paint", () => {
    const r = rig({ painted: false });
    expect(r.runs).toEqual([]);
    r.paint();
    expect(r.since()).toEqual([{ after: 0, scope: "all" }]);
  });

  test("with the switch off, nothing runs", () => {
    const r = rig({ on: false });
    expect(r.runs).toEqual([]);
  });
});

describe("Calendar's change notice", () => {
  test("a burst runs the Mac's calendars once, 3 s after the last notice", () => {
    const r = rig();
    r.runs.length = 0;
    r.triggers.notice();
    r.advance(1_000);
    r.triggers.notice();
    r.advance(1_000);
    r.triggers.notice();
    r.advance(NOTICE_DEBOUNCE_MS - 1);
    expect(r.runs).toEqual([]);
    r.advance(1);
    expect(r.since()).toEqual([{ after: 2_000 + NOTICE_DEBOUNCE_MS, scope: "mac" }]);
  });

  test("runs start at least 30 s apart, and a notice inside the gap runs when it ends", () => {
    const r = rig();
    r.runs.length = 0;
    r.triggers.notice();
    r.advance(NOTICE_DEBOUNCE_MS);
    r.triggers.notice();
    r.advance(5_000);
    r.triggers.notice();
    r.advance(NOTICE_GAP_MS);
    expect(r.since()).toEqual([
      { after: NOTICE_DEBOUNCE_MS, scope: "mac" },
      { after: NOTICE_DEBOUNCE_MS + NOTICE_GAP_MS, scope: "mac" },
    ]);
  });

  test("a notice after the gap runs on the debounce alone", () => {
    const r = rig();
    r.runs.length = 0;
    r.triggers.notice();
    r.advance(NOTICE_DEBOUNCE_MS + NOTICE_GAP_MS);
    r.triggers.notice();
    r.advance(NOTICE_DEBOUNCE_MS);
    expect(r.since().map((x) => x.after)).toEqual([NOTICE_DEBOUNCE_MS, 2 * NOTICE_DEBOUNCE_MS + NOTICE_GAP_MS]);
  });

  test("with the switch off, or turned off before it fires, nothing runs", () => {
    const off = rig({ on: false });
    off.triggers.notice();
    off.advance(MIN);
    expect(off.runs).toEqual([]);

    const r = rig();
    r.runs.length = 0;
    r.triggers.notice();
    r.advance(1_000);
    r.state.on = false;
    r.advance(MIN);
    expect(r.runs).toEqual([]);
  });
});

describe("calendar links", () => {
  test("refresh every hour while the switch is on", () => {
    const r = rig();
    r.runs.length = 0;
    r.advance(2 * LINKS_EVERY_MS);
    expect(r.since()).toEqual([
      { after: LINKS_EVERY_MS, scope: "links" },
      { after: 2 * LINKS_EVERY_MS, scope: "links" },
    ]);
    r.state.on = false;
    r.advance(2 * LINKS_EVERY_MS);
    expect(r.runs).toHaveLength(2);
  });

  test("focus refreshes them only when the last refresh is over an hour old", () => {
    const r = rig();
    r.runs.length = 0;
    r.triggers.focus();
    expect(r.runs).toEqual([]);

    r.state.linksSyncedAt = 1_000_000 + 10 * MIN;
    // A sleeping Mac: the hour passes without the timer firing.
    r.timers.clear();
    r.advance(LINKS_EVERY_MS + 5 * MIN);
    r.triggers.focus();
    expect(r.runs).toEqual([]);

    r.advance(10 * MIN);
    r.triggers.focus();
    r.triggers.focus();
    expect(r.runs.map((x) => x.scope)).toEqual(["links"]);
  });

  test("with the switch off, a stale focus starts nothing", () => {
    const r = rig({ on: false });
    r.timers.clear();
    r.advance(2 * LINKS_EVERY_MS);
    r.triggers.focus();
    expect(r.runs).toEqual([]);
  });
});

describe("stopping", () => {
  test("no trigger fires after stop", () => {
    const r = rig();
    r.runs.length = 0;
    r.triggers.notice();
    r.triggers.stop();
    r.advance(3 * LINKS_EVERY_MS);
    expect(r.runs).toEqual([]);
  });
});
