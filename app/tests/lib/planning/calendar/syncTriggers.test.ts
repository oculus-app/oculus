import { describe, expect, test } from "bun:test";
import {
  LINKS_EVERY_MS,
  NOTICE_DEBOUNCE_MS,
  NOTICE_GAP_MAX_MS,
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
  const state = {
    on: opts.on ?? true,
    linksSyncedAt: null as number | null,
    /** `macExportActivity`. */
    activity: 0,
    /** What a run does once it finishes: write to Calendar, say. */
    afterRun: null as ((scope: CalendarSyncScope) => void) | null,
  };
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
    sync: (scope) => {
      runs.push({ at: now, scope });
      return Promise.resolve().then(() => state.afterRun?.(scope));
    },
    exportActivity: () => state.activity,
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
  /** `advance`, letting each finished run report before the next timer. */
  const advanceSettling = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve));
      const due = [...timers.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      advance(due.at - now);
    }
    now = end;
  };
  const since = () => runs.map((r) => ({ after: r.at - start, scope: r.scope }));
  return { triggers, state, runs, advance, advanceSettling, since, paint: () => paint!(), timers };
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

describe("a notice-driven run that writes to Calendar", () => {
  /** Gaps between the notice-driven runs, start to start. */
  const intervals = (r: ReturnType<typeof rig>) => {
    const at = r.runs.filter((x) => x.scope === "mac").map((x) => x.at);
    return at.slice(1).map((t, i) => t - at[i]);
  };

  test("that commits on every notice backs off to once an hour, not every 30 s", async () => {
    const r = rig();
    r.state.afterRun = (scope) => {
      if (scope === "all") return;
      r.state.activity++;
      r.triggers.notice();
    };
    r.triggers.notice();
    await r.advanceSettling(6 * LINKS_EVERY_MS);
    // 1, 2, 4 … 32 minutes, then the hour cap: 63 minutes, then hourly.
    expect(intervals(r)).toEqual([
      ...[2, 4, 8, 16, 32, 64].map((n) => n * NOTICE_GAP_MS),
      ...[1, 2, 3, 4].map(() => NOTICE_GAP_MAX_MS),
    ]);
  });

  test("one legitimate commit costs one doubled gap, then the gap is 30 s again", async () => {
    const r = rig();
    let writes = 1;
    // The first run commits, and Calendar's notice of it follows.
    r.state.afterRun = (scope) => {
      if (scope === "all" || writes === 0) return;
      writes--;
      r.state.activity++;
      r.triggers.notice();
    };
    r.triggers.notice();
    await r.advanceSettling(70_000);
    // A change the student made in Calendar.
    r.triggers.notice();
    await r.advanceSettling(2 * MIN);
    // After the writing run: 60 s; after the quiet one: 30 s again.
    expect(intervals(r)).toEqual([2 * NOTICE_GAP_MS, NOTICE_GAP_MS]);
  });

  test("a failing export backs off too, and the switch off still stops everything", async () => {
    const r = rig();
    r.state.afterRun = (scope) => {
      if (scope === "all") return;
      r.state.activity++;
      r.triggers.notice();
    };
    r.triggers.notice();
    await r.advanceSettling(10 * MIN);
    expect(intervals(r)).toEqual([2, 4, 8].map((n) => n * NOTICE_GAP_MS));
    const ran = r.runs.length;
    r.state.on = false;
    await r.advanceSettling(3 * LINKS_EVERY_MS);
    expect(r.runs).toHaveLength(ran);
  });

  test("manual and other syncs are unaffected", async () => {
    const r = rig();
    r.state.afterRun = (scope) => {
      if (scope !== "mac") return;
      r.state.activity++;
      r.triggers.notice();
    };
    r.triggers.notice();
    await r.advanceSettling(2 * LINKS_EVERY_MS);
    expect(r.runs.filter((x) => x.scope === "links").map((x) => x.at - r.runs[0].at)).toEqual([LINKS_EVERY_MS, 2 * LINKS_EVERY_MS]);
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
