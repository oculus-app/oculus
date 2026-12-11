import { afterEach, describe, expect, test } from "bun:test";
import { flushSyncEvents, queueSyncEvent, useSyncStore, type SyncProgress } from "@/stores/sync/syncStore";
import { rowStatus } from "@/components/sync/progress/status";

const A = "COMP30026_2026_SM2", B = "MAST20009_2026_SM2", C = "INFO20003_2026_SM2", D = "SWEN20003_2026_SM2";
const subjects = [A, B, C, D].map((code, i) => ({ id: i + 1, code }));

const at = (course: string, phase: string, done = 0, total = 0, label = ""): SyncProgress => ({ course, phase, done, total, label });
const send = (...events: Parameters<typeof queueSyncEvent>[0][]) => {
  for (const event of events) queueSyncEvent(event);
  flushSyncEvents();
};
const progress = (p: SyncProgress) => ({ kind: "progress" as const, progress: p });
const state = (code: string) => useSyncStore.getState().rows[code]?.state;

afterEach(() => {
  flushSyncEvents();
  if (useSyncStore.getState().scraping) useSyncStore.getState().complete(0, false);
});

describe("the sync store keeps a row per subject", () => {
  test("rows wait in the run's order, run on their first event and settle on complete", () => {
    useSyncStore.getState().begin(7, subjects);
    expect(useSyncStore.getState().order).toEqual([A, B, C, D]);
    expect([A, B, C, D].map(state)).toEqual(["waiting", "waiting", "waiting", "waiting"]);
    expect(useSyncStore.getState().count).toEqual({ done: 0, total: 4 });

    send(progress(at(B, "modules", 12, 40, "Week 1")), progress(at(A, "home")));
    expect(useSyncStore.getState().rows[B]).toMatchObject({ state: "running", phase: "modules", done: 12, total: 40, label: "Week 1" });
    expect(useSyncStore.getState().rows[A]).toMatchObject({ state: "running", phase: "home", total: 0 });
    expect(state(C)).toBe("waiting");

    send(progress(at(B, "complete")), { kind: "subjects", done: 1, total: 4 });
    expect(state(B)).toBe("done");
    expect(useSyncStore.getState().count).toEqual({ done: 1, total: 4 });
    // A phase event after its completion never revives it.
    send(progress(at(B, "ed", 1, 3)));
    expect(state(B)).toBe("done");
    expect(useSyncStore.getState().order).toEqual([A, B, C, D]);
  });

  test("a phase that only announces itself drops the last phase's count", () => {
    useSyncStore.getState().begin(7, subjects);
    send(progress(at(A, "modules", 40, 40)), progress(at(A, "files")));
    expect(useSyncStore.getState().rows[A]).toMatchObject({ phase: "files", done: 0, total: 0 });
  });

  test("a subject the engine logs an error for is failed, through its complete", () => {
    useSyncStore.getState().begin(7, subjects);
    send(progress(at(C, "modules", 1, 9)), { kind: "failed", course: C }, progress(at(C, "complete")));
    expect(state(C)).toBe("failed");
  });

  test("the subject count never goes back", () => {
    useSyncStore.getState().begin(7, subjects);
    send({ kind: "subjects", done: 2, total: 4 }, { kind: "subjects", done: 1, total: 4 });
    expect(useSyncStore.getState().count).toEqual({ done: 2, total: 4 });
  });

  test("the lead is the subject running longest, and another subject's events never move it", () => {
    useSyncStore.getState().begin(7, subjects);
    send(progress(at(C, "home")), progress(at(A, "home")));
    expect(useSyncStore.getState().lead).toBe(C);
    send(progress(at(A, "modules", 3, 9)), progress(at(D, "home")), progress(at(A, "modules", 4, 9)));
    expect(useSyncStore.getState().lead).toBe(C);
    const before = useSyncStore.getState().rows[C];
    send(progress(at(A, "modules", 5, 9)));
    expect(useSyncStore.getState().rows[C]).toBe(before);
    send(progress(at(C, "complete")));
    expect(useSyncStore.getState().lead).toBe(A);
  });

  test("a new run starts its rows afresh", () => {
    useSyncStore.getState().begin(7, subjects);
    send(progress(at(A, "complete")), { kind: "subjects", done: 1, total: 4 });
    useSyncStore.getState().complete(1, false);
    useSyncStore.getState().begin(8, subjects.slice(2));
    const s = useSyncStore.getState();
    expect(s.order).toEqual([C, D]);
    expect(s.rows[A]).toBeUndefined();
    expect(s.count).toEqual({ done: 0, total: 2 });
    expect(s.rowsRunId).toBe(8);
    expect(s.ended).toBeNull();
  });

  test("a cancelled run keeps its rows: what finished, what stopped, what never started", () => {
    useSyncStore.getState().begin(7, subjects);
    send(progress(at(A, "complete")), progress(at(B, "ed", 120, 403)));
    useSyncStore.getState().complete(1, true);
    const s = useSyncStore.getState();
    expect(s.ended).toBe("cancelled");
    expect(s.rowsRunId).toBe(7);
    expect(s.order.map((code) => rowStatus(s.rows[code], s.scraping))).toEqual(["done", "stopped", "unstarted", "unstarted"]);
    expect(s.rows[B]).toMatchObject({ done: 120, total: 403 });
  });

  test("a dead Canvas session ends the run as expired, not cancelled", () => {
    useSyncStore.getState().begin(7, subjects);
    send(progress(at(A, "home")));
    useSyncStore.getState().expire();
    expect(useSyncStore.getState().scraping).toBe(true);
    useSyncStore.getState().complete(0, false);
    expect(useSyncStore.getState().ended).toBe("expired");
    expect(rowStatus(useSyncStore.getState().rows[A], false)).toBe("stopped");
  });

  test("events with no run under way (a reload mid-sync) start one", () => {
    useSyncStore.setState({ scraping: false, ended: null, runId: null, order: [], rows: {}, count: null, lead: null });
    send(progress(at(B, "modules", 2, 5)), { kind: "subjects", done: 0, total: 4 });
    const s = useSyncStore.getState();
    expect(s.scraping).toBe(true);
    expect(s.order).toEqual([B]);
    expect(s.count).toEqual({ done: 0, total: 4 });
  });

  test("events after a run has ended start nothing", () => {
    useSyncStore.getState().begin(7, subjects);
    useSyncStore.getState().complete(0, false);
    send(progress(at(A, "home")));
    expect(useSyncStore.getState().scraping).toBe(false);
    expect(state(A)).toBe("waiting");
  });
});

describe("events land in batches", () => {
  test("many events in one ~100 ms window are one store update", async () => {
    useSyncStore.getState().begin(7, subjects);
    let updates = 0;
    const off = useSyncStore.subscribe(() => updates++);
    for (let i = 1; i <= 200; i++) queueSyncEvent(progress(at([A, B, C, D][i % 4], "ed", i, 400)));
    expect(updates).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 150));
    off();
    expect(updates).toBe(1);
    expect(useSyncStore.getState().rows[A]).toMatchObject({ done: 200, total: 400 });
  });

  test("a run's end applies what is still queued first", () => {
    useSyncStore.getState().begin(7, subjects);
    queueSyncEvent(progress(at(D, "complete")));
    useSyncStore.getState().complete(1, false);
    expect(state(D)).toBe("done");
  });
});
