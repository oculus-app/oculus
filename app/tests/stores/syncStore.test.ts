import { describe, expect, test } from "bun:test";
import { useSyncStore } from "@/stores/sync/syncStore";

describe("sync progress", () => {
  test("a late event never moves the run's course count back", () => {
    const store = useSyncStore.getState();
    store.begin(7, [
      { id: 1, code: "A" },
      { id: 2, code: "B" },
      { id: 3, code: "C" },
    ]);
    store.setProgress({ done: 2, total: 3, course: "B", phase: "modules" });
    store.setProgress({ done: 1, total: 3, course: "A", phase: "files" });
    expect(useSyncStore.getState().progress).toEqual({ done: 2, total: 3, course: "A", phase: "files" });
    store.setProgress({ done: 3, total: 3, course: "C", phase: "ed" });
    expect(useSyncStore.getState().progress?.done).toBe(3);
    store.complete(3, false);
  });
});
