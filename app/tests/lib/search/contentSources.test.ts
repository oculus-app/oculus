import { describe, expect, test } from "bun:test";
import { ALL_SOURCES, canUntick, resultsSummary, toggleSource } from "@/lib/search/contentSources";

describe("source tick boxes", () => {
  test("all four are ticked at first and any can be unticked", () => {
    expect(ALL_SOURCES).toEqual(["slides", "lectures", "discussion", "lessons"]);
    expect(canUntick(ALL_SOURCES, "lectures")).toBe(true);
  });

  test("unticking and re-ticking keep the boxes' own order", () => {
    const off = toggleSource(ALL_SOURCES, "slides");
    expect(off).toEqual(["lectures", "discussion", "lessons"]);
    expect(toggleSource(off, "slides")).toEqual([...ALL_SOURCES]);
  });

  test("the last ticked box cannot be unticked, but an unticked one can be ticked", () => {
    expect(canUntick(["lessons"], "lessons")).toBe(false);
    expect(toggleSource(["lessons"], "lessons")).toEqual(["lessons"]);
    expect(canUntick(["lessons"], "slides")).toBe(true);
    expect(toggleSource(["lessons"], "slides")).toEqual(["slides", "lessons"]);
  });

  test("the summary counts results and terms, and a failed source", () => {
    expect(resultsSummary(11, 3, 0)).toBe("11 results in 3 terms");
    expect(resultsSummary(1, 1, 0)).toBe("1 result in 1 term");
    expect(resultsSummary(7, 2, 1)).toBe("7 results in 2 terms, 1 source failed");
  });
});
