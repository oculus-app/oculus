import { describe, expect, test } from "bun:test";
import { lectureShortLabel } from "@/lib/lectures";

describe("lectureShortLabel", () => {
  test("extracts Lecture <N> when the title carries a lecture number", () => {
    expect(lectureShortLabel("Lecture 15")).toBe("Lecture 15");
    expect(lectureShortLabel("L15")).toBe("Lecture 15");
    expect(lectureShortLabel("Lec 15: Quicksort")).toBe("Lecture 15");
    expect(lectureShortLabel("COMP10002 Lecture 15 - Sorting")).toBe("Lecture 15");
    expect(lectureShortLabel("Lec. 15 - Sorting")).toBe("Lecture 15");
    expect(lectureShortLabel("Lec15")).toBe("Lecture 15");
    expect(lectureShortLabel("Lecture #15")).toBe("Lecture 15");
    expect(lectureShortLabel("L05 - Heaps")).toBe("Lecture 5");
    expect(lectureShortLabel("lecture 7")).toBe("Lecture 7");
    expect(lectureShortLabel("COMP10002_L15_Quicksort")).toBe("Lecture 15");
  });

  test("returns titles without a lecture number unchanged", () => {
    for (const title of [
      "Week 3 tutorial",
      "2026 revision",
      "BIOL10004 - Cells",
      "Lecture 2026-03-04",
      "Lectures 1-3 review",
      "Workshop 4",
      "Select 15 items",
      "Exam review",
      "",
    ]) {
      expect(lectureShortLabel(title)).toBe(title);
    }
  });
});
