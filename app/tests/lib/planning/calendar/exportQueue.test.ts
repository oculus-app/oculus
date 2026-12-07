import { describe, expect, test } from "bun:test";
import { runQueue } from "@/lib/planning/calendar/export/queue";

/** A run that waits to be let go, so a test can act while it is in flight. */
function gatedRuns() {
  const log: string[] = [];
  const gates: (() => void)[] = [];
  let n = 0;
  const run = async () => {
    const id = ++n;
    log.push(`start ${id}`);
    await new Promise<void>((resolve) => gates.push(resolve));
    log.push(`end ${id}`);
  };
  const release = async () => {
    while (gates.length === 0) await Promise.resolve();
    gates.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { log, run, release };
}

describe("the export's run queue", () => {
  test("a call while a run is in flight queues one more after it", async () => {
    const g = gatedRuns();
    const q = runQueue(g.run);
    const first = q.sync();
    q.sync();
    q.sync();
    await g.release();
    await g.release();
    await first;
    expect(g.log).toEqual(["start 1", "end 1", "start 2", "end 2"]);
  });

  test("turning off waits out the run in flight and starts none meanwhile", async () => {
    const g = gatedRuns();
    const q = runQueue(g.run);
    q.sync();
    const off = q.whilePaused(async () => {
      g.log.push("step");
      await q.sync();
      g.log.push("step done");
    });
    q.sync();
    await g.release();
    await off;
    expect(g.log).toEqual(["start 1", "end 1", "step", "step done"]);
  });

  test("a run asked for during one that fails still happens", async () => {
    const log: string[] = [];
    let n = 0;
    let failing = (id: number) => id === 1;
    const q: ReturnType<typeof runQueue> = runQueue(async () => {
      const id = ++n;
      log.push(`run ${id}`);
      await Promise.resolve();
      if (id === 1) void q.sync();
      if (failing(id)) throw new Error("Couldn't save to Calendar");
    });
    await q.sync();
    expect(log).toEqual(["run 1", "run 2"]);
    failing = () => true;
    await expect(q.sync()).rejects.toThrow("Couldn't save to Calendar");
  });
});
