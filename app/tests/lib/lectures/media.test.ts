import { describe, expect, test } from "bun:test";
import { cuesBetween, fmtRange, spanAt, type Cue } from "@/lib/lectures/media";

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

describe("fmtRange", () => {
  test("formats minute ranges with an en dash", () => {
    expect(fmtRange(1445, 1530)).toBe("24:05\u201325:30");
    expect(fmtRange(0, 65)).toBe("0:00\u20131:05");
    expect(fmtRange(1445.9, 1530.4)).toBe("24:05\u201325:30");
  });

  test("includes hours on both sides when either side reaches an hour", () => {
    expect(fmtRange(3590, 3615)).toBe("0:59:50\u20131:00:15");
    expect(fmtRange(3600, 3665)).toBe("1:00:00\u20131:01:05");
    expect(fmtRange(0, 3600)).toBe("0:00:00\u20131:00:00");
  });
});

describe("cuesBetween", () => {
  const cues: Cue[] = [
    { start: 0, end: 10, text: "before" },
    { start: 10, end: 15, text: "touches start" },
    { start: 14, end: 18, text: "overlaps start" },
    { start: 18, end: 22, text: "inside" },
    { start: 22, end: 28, text: "overlaps end" },
    { start: 25, end: 30, text: "touches end" },
    { start: 30, end: 40, text: "after" },
  ];

  test("returns overlapping cues in order and excludes cues touching boundaries", () => {
    expect(cuesBetween(cues, 15, 25).map((c) => c.text)).toEqual([
      "overlaps start",
      "inside",
      "overlaps end",
    ]);
  });

  test("includes a cue spanning the entire stretch", () => {
    const spanning: Cue[] = [{ start: 10, end: 50, text: "long sentence" }];
    expect(cuesBetween(spanning, 20, 30)).toEqual(spanning);
  });

  test("returns empty for empty or inverted stretches and empty cue lists", () => {
    expect(cuesBetween(cues, 20, 20)).toEqual([]);
    expect(cuesBetween(cues, 25, 15)).toEqual([]);
    expect(cuesBetween(cues, NaN, 20)).toEqual([]);
    expect(cuesBetween([], 10, 20)).toEqual([]);
  });
});
