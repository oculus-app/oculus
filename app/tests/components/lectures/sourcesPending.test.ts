import { describe, expect, test } from "bun:test";
import { sourcesPending } from "@/components/lectures/player/useLectureSources";

// "Not known yet" is loading, never "not downloaded": the player shows its
// black frame, not Download video, until a file on disk has its URL.

const onDisk = { id: "a", video_path: "lectures/a/source1.mp4", video2_path: null };
const missing = { id: "a", video_path: null, video2_path: null };

describe("a lecture's sources before their URLs resolve", () => {
  test("a fresh mount with a file on disk is pending", () => {
    expect(sourcesPending(null, onDisk)).toBe(true);
  });

  test("still pending while the URLs are another lecture's", () => {
    expect(sourcesPending("b", onDisk)).toBe(true);
    expect(sourcesPending("b", { ...missing, video2_path: "lectures/a/source2.mp4" })).toBe(true);
  });

  test("not pending once resolved for this lecture", () => {
    expect(sourcesPending("a", onDisk)).toBe(false);
  });

  test("a lecture with nothing on disk is never pending: it offers the download", () => {
    expect(sourcesPending(null, missing)).toBe(false);
  });
});
