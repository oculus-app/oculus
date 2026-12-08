import { describe, expect, test } from "bun:test";
import { mergeScopes, scopeQueue, type CalendarSyncScope } from "@/lib/planning/calendar/sync/queue";
import { runScope } from "@/lib/planning/calendar/sync/run";

/** Runs that wait to be let go, so a test can call while one is in flight. */
function gatedRuns(fail?: (scope: CalendarSyncScope) => string[]) {
  const log: string[] = [];
  const gates: (() => void)[] = [];
  const run = async (scope: CalendarSyncScope) => {
    log.push(`start ${scope}`);
    await new Promise<void>((resolve) => gates.push(resolve));
    log.push(`end ${scope}`);
    return fail?.(scope) ?? [];
  };
  const release = async () => {
    while (gates.length === 0) await Promise.resolve();
    gates.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { log, run, release };
}

describe("merging scopes", () => {
  test("two different scopes make all, and all covers either", () => {
    expect(mergeScopes("links", "mac")).toBe("all");
    expect(mergeScopes("mac", "mac")).toBe("mac");
    expect(mergeScopes("all", "links")).toBe("all");
    expect(mergeScopes(null, "links")).toBe("links");
    expect(mergeScopes("mac", null)).toBe("mac");
  });
});

describe("the calendar sync queue", () => {
  test("runs never overlap: calls during a run queue one more after it", async () => {
    const g = gatedRuns();
    const busy: boolean[] = [];
    const q = scopeQueue(g.run, { busy: (b) => busy.push(b) });
    const first = q.request("links");
    const second = q.request("links");
    const third = q.request("links");
    expect(second).toBe(third);
    await g.release();
    await g.release();
    await Promise.all([first, second]);
    expect(g.log).toEqual(["start links", "end links", "start links", "end links"]);
    expect(busy).toEqual([true, false]);
  });

  test("a queued run keeps every scope asked for", async () => {
    const g = gatedRuns();
    const q = scopeQueue(g.run);
    const first = q.request("links");
    const mac = q.request("mac");
    const links = q.request("links");
    await g.release();
    await g.release();
    await Promise.all([first, mac, links]);
    expect(g.log).toEqual(["start links", "end links", "start all", "end all"]);
  });

  test("each call resolves with the failures of the run that covered it", async () => {
    const g = gatedRuns((scope) => (scope === "all" ? ["Mac Calendar: offline"] : []));
    const q = scopeQueue(g.run);
    const first = q.request("links");
    const queued = q.request("all");
    await g.release();
    await g.release();
    expect(await first).toEqual([]);
    expect(await queued).toEqual(["Mac Calendar: offline"]);
  });

  test("a run asked for during a failed one still happens", async () => {
    let n = 0;
    const log: string[] = [];
    const q = scopeQueue(async (scope) => {
      log.push(`${++n} ${scope}`);
      await Promise.resolve();
      if (n === 1) throw new Error("boom");
      return [];
    });
    const first = q.request("mac");
    const second = q.request("links");
    await expect(first).rejects.toThrow("boom");
    expect(await second).toEqual([]);
    expect(log).toEqual(["1 mac", "2 links"]);
  });

  test("turning the switch off mid-run: the run finishes and a queued automatic one never starts", async () => {
    const g = gatedRuns();
    let on = true;
    const busy: boolean[] = [];
    const q = scopeQueue(g.run, { autoAllowed: () => on, busy: (b) => busy.push(b) });
    const first = q.request("all", true);
    const queued = q.request("mac", true);
    on = false;
    await g.release();
    expect(await first).toEqual([]);
    expect(await queued).toEqual([]);
    expect(g.log).toEqual(["start all", "end all"]);
    expect(busy).toEqual([true, false]);
  });

  test("with the switch off, a queued manual run still runs, without the automatic part", async () => {
    const g = gatedRuns();
    let on = true;
    const q = scopeQueue(g.run, { autoAllowed: () => on });
    const first = q.request("links");
    q.request("mac", true);
    const manual = q.request("links");
    on = false;
    await g.release();
    await g.release();
    await Promise.all([first, manual]);
    expect(g.log).toEqual(["start links", "end links", "start links", "end links"]);
  });
});

describe("one sync's steps", () => {
  const parts = (log: string[], failing: string[] = []) => ({
    links: async () => {
      log.push("links");
      if (failing.includes("links")) throw new Error("no network");
      return failing.includes("link") ? ["Timetable: timed out"] : [];
    },
    mac: async () => {
      log.push("mac");
      if (failing.includes("mac")) throw "Calendar is busy";
    },
    export: async () => {
      log.push("export");
      if (failing.includes("export")) throw new Error("Couldn't save to Calendar");
    },
  });

  test("each scope runs its own steps in order", async () => {
    for (const [scope, steps] of [["links", ["links"]], ["mac", ["mac", "export"]], ["all", ["links", "mac", "export"]]] as const) {
      const log: string[] = [];
      expect(await runScope(scope, parts(log))).toEqual([]);
      expect(log).toEqual([...steps]);
    }
  });

  test("a step that fails doesn't stop the others, and is named", async () => {
    const log: string[] = [];
    const failures = await runScope("all", parts(log, ["links", "mac", "export"]));
    expect(log).toEqual(["links", "mac", "export"]);
    expect(failures).toEqual([
      "Calendar links: no network",
      "Mac Calendar: Calendar is busy",
      "Oculus calendar: Couldn't save to Calendar",
    ]);
    expect(await runScope("links", parts([], ["link"]))).toEqual(["Timetable: timed out"]);
  });
});
