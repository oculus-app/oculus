import { describe, expect, spyOn, test } from "bun:test";
import * as core from "@tauri-apps/api/core";
import * as dataDir from "@/hooks/backend/useDataDir";
import { mediaSrc, spanAt } from "@/lib/lectures/media";

describe("chronological playback spans", () => {
  test("selects the last started entry, including exact boundaries and duplicate starts", () => {
    const starts = [0, 12, 12, 40];
    expect(spanAt(starts, -1)).toBe(-1);
    expect(spanAt(starts, 0)).toBe(0);
    expect(spanAt(starts, 11.99)).toBe(0);
    expect(spanAt(starts, 12)).toBe(2);
    expect(spanAt(starts, 39.99)).toBe(2);
    expect(spanAt(starts, 40)).toBe(3);
    expect(spanAt(starts, Infinity)).toBe(3);
    expect(spanAt(starts, NaN)).toBe(-1);
    expect(spanAt([], 10)).toBe(-1);
  });
});

describe("mediaSrc path resolution", () => {
  test("keeps Unix, Windows drive, and UNC paths absolute and prefixes relative paths with dataDir", async () => {
    const invoke = spyOn(core, "invoke").mockResolvedValue({ port: 4321, token: "tok" });
    const load = spyOn(dataDir, "loadDataDir").mockResolvedValue("C:/Users/x/Oculus");
    try {
      for (const absolute of [
        "/Users/x/Library/Application Support/com.tchan.oculus/courses/a.mp4",
        "C:\\Users\\x\\Oculus\\courses\\a.mp4",
        "C:/Users/x/Oculus/courses/a.mp4",
        "\\\\server\\share\\video.mp4",
      ]) {
        const url = new URL(await mediaSrc(absolute));
        expect(url.searchParams.get("path")).toBe(absolute);
      }
      expect(load).toHaveBeenCalledTimes(0);

      const relUrl = new URL(await mediaSrc("courses/COMP1000/Recordings/l1.mp4"));
      expect(relUrl.searchParams.get("path")).toBe("C:/Users/x/Oculus/courses/COMP1000/Recordings/l1.mp4");
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      load.mockRestore();
      invoke.mockRestore();
    }
  });
});
