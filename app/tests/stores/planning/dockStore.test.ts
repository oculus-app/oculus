import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { HarnessThread } from "@/lib/harness/types";
import { createDockStore, DOCK_THREADS_KEPT, recordThread } from "@/stores/planning/dockStore";

const previous = (globalThis as { localStorage?: Storage }).localStorage;
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
  });
});
afterEach(() => {
  Object.assign(globalThis, { localStorage: previous });
});

/** A store over a fake database holding the threads in `alive`. */
function rig(alive: Set<number>) {
  return createDockStore(async (ids) => ids.filter((id) => alive.has(id)).map((id) => ({ id }) as HarnessThread));
}

describe("the dock's threads", () => {
  test("a send with no thread puts the dock on the new one, listed first", () => {
    const store = rig(new Set());
    store.getState().started(4);
    store.getState().started(9);
    expect(store.getState()).toMatchObject({ threadId: 9, threads: [9, 4] });
    expect(JSON.parse(storage.get("oculus-tasks-dock-threads")!)).toEqual([9, 4]);
  });

  test("the list is newest first, once each, and capped", () => {
    expect(recordThread([3, 2, 1], 2)).toEqual([2, 3, 1]);
    const many = Array.from({ length: DOCK_THREADS_KEPT }, (_, i) => i + 1);
    expect(recordThread(many, 99)).toEqual([99, ...many.slice(0, DOCK_THREADS_KEPT - 1)]);
  });

  test("switching and New change the thread, not the list", () => {
    const store = rig(new Set());
    store.getState().started(4);
    store.getState().started(9);
    store.getState().setThread(4);
    expect(store.getState()).toMatchObject({ threadId: 4, threads: [9, 4] });
    store.getState().setThread(null);
    expect(store.getState()).toMatchObject({ threadId: null, threads: [9, 4] });
  });

  test("the list survives a relaunch; the open thread is the session's", () => {
    rig(new Set()).getState().started(7);
    expect(rig(new Set()).getState()).toMatchObject({ threadId: null, threads: [7] });
  });

  test("a deleted thread is dropped, and the dock leaves it if it was on it", async () => {
    const alive = new Set([2, 3]);
    const store = rig(alive);
    for (const id of [1, 2, 3]) store.getState().started(id);
    store.getState().setThread(1);
    const rows = await store.getState().prune();
    expect(rows.map((t) => t.id)).toEqual([3, 2]);
    expect(store.getState()).toMatchObject({ threadId: null, threads: [3, 2] });
    expect(JSON.parse(storage.get("oculus-tasks-dock-threads")!)).toEqual([3, 2]);
  });

  test("a thread started while the read was out is kept", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const store = createDockStore(async (ids) => {
      await gate;
      return ids.filter((id) => id !== 1).map((id) => ({ id }) as HarnessThread);
    });
    store.getState().started(1);
    store.getState().started(2);
    const pruning = store.getState().prune();
    store.getState().started(5);
    release();
    await pruning;
    expect(store.getState()).toMatchObject({ threadId: 5, threads: [5, 2] });
  });
});

describe("the dock's box and panes", () => {
  test("the box is saved across relaunches, and reset clears it", () => {
    const box = { x: 100, y: 120, w: 420, h: 500 };
    rig(new Set()).getState().setBox(box);
    expect(rig(new Set()).getState().box).toEqual(box);
    rig(new Set()).getState().setBox(null);
    expect(storage.has("oculus-tasks-dock-box")).toBe(false);
    expect(rig(new Set()).getState().box).toBeNull();
  });

  test("a stored value that is not a box is the default", () => {
    storage.set("oculus-tasks-dock-box", JSON.stringify({ x: 1, y: "a" }));
    storage.set("oculus-tasks-dock-threads", "not json");
    expect(rig(new Set()).getState()).toMatchObject({ box: null, threads: [] });
  });

  test("each pane opens its own panel", () => {
    const store = rig(new Set());
    store.getState().setOpen(1, true);
    store.getState().setOpen(2, true);
    store.getState().setOpen(1, false);
    expect(store.getState().open).toEqual({ 2: true });
    const before = store.getState();
    store.getState().setOpen(1, false);
    expect(store.getState()).toBe(before);
  });

  test("page context and selection are tracked per pane with reference stability", () => {
    const store = rig(new Set());
    const page1 = { kind: "tasks" as const, tag: null };
    const page2 = { kind: "task" as const, task: { id: 9, title: "Write report" } };
    store.getState().setPage(1, page1);
    store.getState().setPage(2, page2);
    expect(store.getState().page).toEqual({ 1: page1, 2: page2 });

    const sel = [
      { id: 12, title: "Implement kNN" },
      { id: 13, title: "Write report" },
    ];
    store.getState().setSelected(1, sel);
    const snap = store.getState();
    // Same ids and titles in the same order is a no-op.
    store.getState().setSelected(1, sel.map((t) => ({ ...t })));
    expect(store.getState()).toBe(snap);
    // Clearing pane 1 leaves pane 2 untouched.
    store.getState().setSelected(1, []);
    store.getState().setPage(1, null);
    expect(store.getState().selected).toEqual({});
    expect(store.getState().page).toEqual({ 2: page2 });
  });
});

describe("the applied marks", () => {
  test("settle records each card at its applied time, and a repeat changes nothing", () => {
    const store = rig(new Set());
    store.getState().settle({ "4.0": "t1" });
    const once = store.getState();
    store.getState().settle({ "4.0": "t1" });
    expect(store.getState()).toBe(once);
    store.getState().settle({ "4.0": "t2", "5.0": "t1" });
    expect(store.getState().settled).toEqual({ "4.0": "t2", "5.0": "t1" });
  });
});
