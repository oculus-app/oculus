import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LectureCutRowView } from "@/components/settings/library/embedding/LectureCutRow";
import * as cut from "@/lib/lectures/cut";
import { useLectureCuts } from "@/stores/lectures/lectureCutStore";

// Settings → Search index: the row that cuts lectures downloaded before the
// app cut by itself. Cutting is local; nothing here embeds.

type Slice = Partial<
  Pick<ReturnType<typeof useLectureCuts.getState>, "uncut" | "queued" | "total" | "failed" | "starting" | "error">
>;

const blank = { uncut: null, queued: 0, total: 0, failed: 0, starting: false, error: null };

function render(slice: Slice): string {
  // Zustand's server hook reads the initial snapshot, not the live one.
  const snapshot = useLectureCuts.getInitialState();
  const original = { ...snapshot };
  Object.assign(snapshot, blank, slice);
  try {
    return renderToStaticMarkup(<LectureCutRowView />);
  } finally {
    Object.assign(snapshot, original);
  }
}

afterEach(() => useLectureCuts.setState(blank));

describe("Settings' cut of older lectures", () => {
  test("hidden while nothing is uncut and nothing has run", () => {
    expect(render({})).toBe("");
    expect(render({ uncut: 0 })).toBe("");
  });

  test("offers the cut with its count, free and on this Mac", () => {
    const html = render({ uncut: 47 });
    expect(html).toContain("Cut 47 older lectures");
    expect(html).toContain("Free, and runs on this Mac.");
    expect(html).not.toContain("disabled=\"\"");
    expect(render({ uncut: 1 })).toContain("Cut 1 older lecture<");
  });

  test("counts the queue down while cuts run", () => {
    const html = render({ uncut: 47, queued: 45, total: 47 });
    expect(html).toContain("Cutting 3 of 47");
    expect(html).toContain("Cutting…");
    expect(html).toContain("disabled=\"\"");
    expect(html).not.toContain("Cut 47 older lectures");
    expect(render({ starting: true })).toContain("Cutting…");
  });

  test("says All cut once the run is over, and how many failed", () => {
    const html = render({ uncut: 0, total: 47, failed: 2 });
    expect(html).toContain("All cut");
    expect(html).toContain("disabled=\"\"");
    expect(html).toContain("45 lectures cut. Index embeds their frames.");
    expect(html).toContain("2 lectures could not be cut. Open one to see why and try again.");
  });

  test("events count the run down, keep its size and tally failures", async () => {
    const state = spyOn(cut, "getLectureCutState").mockResolvedValue({ uncut: 0, queued: 0 });
    try {
      useLectureCuts.setState({ uncut: 3, queued: 3, total: 3 });
      const { onEvent } = useLectureCuts.getState();
      onEvent({ lectureId: "a", status: "running", queued: 3 });
      onEvent({ lectureId: "a", status: "error", queued: 2 });
      onEvent({ lectureId: "b", status: "ready", queued: 1 });
      expect(useLectureCuts.getState()).toMatchObject({ queued: 1, total: 3, failed: 1 });
      expect(state).not.toHaveBeenCalled();
      onEvent({ lectureId: "c", status: "ready", queued: 0 });
      // Drained: what is left is read back from Rust.
      await Promise.resolve();
      expect(state).toHaveBeenCalledTimes(1);
      await new Promise((r) => setTimeout(r, 0));
      expect(useLectureCuts.getState()).toMatchObject({ uncut: 0, queued: 0, total: 3 });
    } finally {
      state.mockRestore();
    }
  });

  test("the button queues through Rust and takes the queue as the run's size", async () => {
    const queue = spyOn(cut, "cutUncutLectures").mockResolvedValue(47);
    const state = spyOn(cut, "getLectureCutState").mockResolvedValue({ uncut: 47, queued: 47 });
    try {
      useLectureCuts.setState({ uncut: 47, failed: 2, total: 5 });
      await useLectureCuts.getState().start();
      expect(queue).toHaveBeenCalledTimes(1);
      expect(useLectureCuts.getState()).toMatchObject({
        queued: 47,
        total: 47,
        failed: 0,
        starting: false,
        error: null,
      });
    } finally {
      queue.mockRestore();
      state.mockRestore();
    }
  });
});
