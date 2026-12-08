import { describe, expect, test } from "bun:test";
import { createReloadScheduler, type ReloadTimers } from "@/lib/platform/reloadScheduler";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** Deterministic fake clock and timers; `tick(ms)` fires due timers in order. */
function fakeClock() {
  let now = 1000;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();

  const clock: ReloadTimers = {
    now: () => now,
    set: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clear: (id) => {
      timers.delete(id as unknown as number);
    },
  };

  const tick = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, entry]) => entry.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, entry] = due;
      now = entry.at;
      timers.delete(id);
      entry.fn();
    }
    now = end;
  };

  return { clock, tick, now: () => now, pendingCount: () => timers.size };
}

const flushMicrotasks = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("createReloadScheduler", () => {
  test("fires immediately on the leading trigger when idle", () => {
    const { clock, now } = fakeClock();
    const calls: number[] = [];
    const scheduler = createReloadScheduler(() => { calls.push(now()); }, { intervalMs: 400, timers: clock });

    scheduler.trigger();
    expect(calls).toEqual([1000]);
  });

  test("coalesces bursts within the interval and runs one trailing call after the last event", () => {
    const { clock, tick, now } = fakeClock();
    const calls: number[] = [];
    const scheduler = createReloadScheduler(() => { calls.push(now()); }, { intervalMs: 400, timers: clock });

    scheduler.trigger(); // t=1000 -> leading
    tick(50);
    scheduler.trigger(); // t=1050
    tick(100);
    scheduler.trigger(); // t=1150
    tick(249);
    expect(calls).toEqual([1000]);

    tick(1); // t=1400 -> trailing
    expect(calls).toEqual([1000, 1400]);

    // Idle after trailing: no extra call.
    tick(1000);
    expect(calls).toEqual([1000, 1400]);

    // After an idle gap >= interval, the next trigger leads again.
    scheduler.trigger(); // t=2400
    expect(calls).toEqual([1000, 1400, 2400]);
  });

  test("guarantees a trailing call after a multi-interval continuous burst", () => {
    const { clock, tick, now } = fakeClock();
    const calls: number[] = [];
    const scheduler = createReloadScheduler(() => { calls.push(now()); }, { intervalMs: 400, timers: clock });

    // Events every 100 ms from t=1000 to t=1900.
    for (let i = 0; i < 10; i++) {
      scheduler.trigger();
      if (i < 9) tick(100);
    }
    expect(calls).toEqual([1000, 1400, 1800]);

    // Last event was at t=1900 (100 ms after t=1800) -> trailing call lands at t=2200.
    tick(299);
    expect(calls).toEqual([1000, 1400, 1800]);
    tick(1);
    expect(calls).toEqual([1000, 1400, 1800, 2200]);
  });

  test("debounces single changes when leading is false, and respects maxWaitMs under a continuous burst", () => {
    const { clock, tick, now } = fakeClock();
    const calls: number[] = [];
    const scheduler = createReloadScheduler(
      () => { calls.push(now()); },
      { intervalMs: 300, leading: false, maxWaitMs: 800, timers: clock },
    );

    // Single event waits for the 300 ms settle delay.
    scheduler.trigger(); // t=1000
    tick(299);
    expect(calls).toEqual([]);
    tick(1); // t=1300
    expect(calls).toEqual([1300]);

    // Continuous burst (every 200 ms < 300 ms) still fires every 800 ms and trails at the end.
    tick(700); // t=2000
    for (let i = 0; i < 6; i++) {
      scheduler.trigger(); // 2000, 2200, 2400, 2600, 2800, 3000
      if (i < 5) tick(200);
    }
    expect(calls).toEqual([1300, 2800]);

    // 300 ms after the final event at t=3000, the trailing run loads the final state.
    tick(299);
    expect(calls).toEqual([1300, 2800]);
    tick(1);
    expect(calls).toEqual([1300, 2800, 3300]);
  });

  test("does not overlap while a reload is in flight and coalesces triggers to one rerun", async () => {
    const { clock, tick, now } = fakeClock();
    const calls: number[] = [];
    const flights: ReturnType<typeof deferred>[] = [];
    const scheduler = createReloadScheduler(() => {
      calls.push(now());
      const d = deferred();
      flights.push(d);
      return d.promise;
    }, { intervalMs: 400, timers: clock });

    // Leading run starts at t=1000 and stays in flight past the 400 ms interval.
    scheduler.trigger();
    expect(calls).toEqual([1000]);

    tick(100);
    scheduler.trigger();
    tick(200);
    scheduler.trigger();
    tick(300); // t=1600, past 400 ms, still in flight -> no overlap.
    expect(calls).toEqual([1000]);

    // Once the first run settles at t=1600, one coalesced rerun starts immediately.
    flights[0].resolve();
    await flushMicrotasks();
    expect(calls).toEqual([1000, 1600]);

    // Trigger arriving during a fast run (< interval) waits the remainder of the interval.
    tick(50); // t=1650
    scheduler.trigger();
    tick(50); // t=1700
    flights[1].resolve();
    await flushMicrotasks();
    expect(calls).toEqual([1000, 1600]);

    tick(299); // t=1999
    expect(calls).toEqual([1000, 1600]);
    tick(1); // t=2000 (1600 + 400)
    expect(calls).toEqual([1000, 1600, 2000]);

    // A rejected run still clears inFlight and lets a pending rerun proceed.
    tick(100); // t=2100
    scheduler.trigger();
    flights[2].reject(new Error("sqlite busy"));
    await flushMicrotasks();
    tick(300); // t=2400
    expect(calls).toEqual([1000, 1600, 2000, 2400]);
  });

  test("cancel stops pending timers, drops in-flight follow-ups, and ignores later triggers", async () => {
    const { clock, tick, pendingCount } = fakeClock();
    let calls = 0;
    const flight = deferred();
    const scheduler = createReloadScheduler(() => {
      calls++;
      return calls === 1 ? flight.promise : undefined;
    }, { intervalMs: 400, timers: clock });

    scheduler.trigger(); // call 1 in flight
    scheduler.trigger(); // queued behind call 1
    expect(calls).toBe(1);

    scheduler.cancel();
    flight.resolve();
    await flushMicrotasks();
    tick(2000);
    scheduler.trigger();
    tick(2000);
    expect(calls).toBe(1);
    expect(pendingCount()).toBe(0);

    // Also cancels a pending debounced timer before it fires.
    let debouncedCalls = 0;
    const debounced = createReloadScheduler(
      () => { debouncedCalls++; },
      { intervalMs: 300, leading: false, maxWaitMs: 800, timers: clock },
    );
    debounced.trigger();
    expect(pendingCount()).toBe(1);
    debounced.cancel();
    expect(pendingCount()).toBe(0);
    tick(1000);
    expect(debouncedCalls).toBe(0);
  });
});
