import { describe, expect, test } from "bun:test";
import type { Subject } from "@/lib/db";
import { earlierSummary, foldOpensFor, gridMove, matchSubjects, splitSubjects } from "@/lib/search/subjectGrid";

const subject = (id: number, code: string, name: string, term_name: string, term_sort: string, is_current = false) =>
  ({ id, code, name, term_name, term_sort, is_current }) as Subject;

const ALL = [
  subject(1, "MAST10006", "Calculus 2", "Semester 2, 2026", "2026-07", true),
  subject(2, "COMP10001", "Foundations of Computing", "Semester 2, 2026", "2026-07", true),
  subject(3, "MAST10005", "Calculus 1", "Semester 1, 2026", "2026-02"),
  subject(4, "CHEM10003", "Chemistry 1", "Semester 1, 2026", "2026-02"),
  subject(5, "MAST10007", "Linear Algebra", "Semester 2, 2025", "2025-07"),
  subject(6, "STAT10001_2024_SM1 ", "Statistics (STAT10001_2024_SM1 )", "Semester 1, 2024", "2024-02"),
];

describe("matchSubjects", () => {
  test("an empty field keeps every subject", () => {
    expect(matchSubjects(ALL, "  ")).toHaveLength(ALL.length);
  });
  test("matches code or name, in any case", () => {
    expect(matchSubjects(ALL, "calc").map((s) => s.id)).toEqual([1, 3]);
    expect(matchSubjects(ALL, "comp10").map((s) => s.id)).toEqual([2]);
  });
  test("every word must match, in either field", () => {
    expect(matchSubjects(ALL, "mast calculus 2").map((s) => s.id)).toEqual([1]);
    expect(matchSubjects(ALL, "zzz")).toEqual([]);
  });
});

describe("splitSubjects", () => {
  test("this term by code, earlier terms newest first", () => {
    const split = splitSubjects(ALL);
    expect(split.thisTerm.map((s) => s.code)).toEqual(["COMP10001", "MAST10006"]);
    expect(split.thisTermName).toBe("Semester 2, 2026");
    expect(split.earlier.map((t) => t.name)).toEqual(["Semester 1, 2026", "Semester 2, 2025", "Semester 1, 2024"]);
    expect(split.earlier[0].subjects.map((s) => s.code)).toEqual(["CHEM10003", "MAST10005"]);
  });
  test("a filter that only hits earlier terms leaves this term empty", () => {
    expect(splitSubjects(matchSubjects(ALL, "algebra")).thisTerm).toEqual([]);
  });
  test("mixed current terms are called This term", () => {
    const mixed = [...ALL.slice(0, 2), subject(9, "ARTS10001", "Arts", "Summer, 2026", "2026-01", true)];
    expect(splitSubjects(mixed).thisTermName).toBe("This term");
  });
  test("a subject with no term goes under No term", () => {
    const s = subject(7, "X1", "X", "", "");
    s.term_name = null;
    expect(splitSubjects([s]).earlier[0].name).toBe("No term");
  });
});

describe("the fold", () => {
  test("opens by itself only when typed text matches an earlier term", () => {
    expect(foldOpensFor("", splitSubjects(ALL))).toBe(false);
    expect(foldOpensFor("calc", splitSubjects(matchSubjects(ALL, "calc")))).toBe(true);
    expect(foldOpensFor("comp", splitSubjects(matchSubjects(ALL, "comp")))).toBe(false);
  });
  test("summarises its terms and subjects", () => {
    expect(earlierSummary(splitSubjects(ALL).earlier)).toBe("3 terms · 4 subjects");
    expect(earlierSummary(splitSubjects([ALL[4]]).earlier)).toBe("1 term · 1 subject");
  });
});

// Two grids of three columns, 100 wide, then a short grid of two below them.
const at = (top: number, col: number) => ({ top, left: col * 100, width: 90 });
const RECTS = [at(0, 0), at(0, 1), at(0, 2), at(50, 0), at(50, 1), at(200, 0), at(200, 1)];

describe("gridMove", () => {
  test("← → step through reading order and stop at the ends", () => {
    expect(gridMove(RECTS, 0, "ArrowRight")).toBe(1);
    expect(gridMove(RECTS, 2, "ArrowRight")).toBe(3);
    expect(gridMove(RECTS, 3, "ArrowLeft")).toBe(2);
    expect(gridMove(RECTS, 0, "ArrowLeft")).toBeNull();
    expect(gridMove(RECTS, 6, "ArrowRight")).toBeNull();
  });
  test("↓ and ↑ keep the column, and cross into the next grid", () => {
    expect(gridMove(RECTS, 1, "ArrowDown")).toBe(4);
    expect(gridMove(RECTS, 4, "ArrowDown")).toBe(6);
    expect(gridMove(RECTS, 6, "ArrowUp")).toBe(4);
    expect(gridMove(RECTS, 3, "ArrowUp")).toBe(0);
  });
  test("↓ from a column the next row lacks lands on its nearest tile", () => {
    expect(gridMove(RECTS, 2, "ArrowDown")).toBe(4);
  });
  test("↑ from the first row is the field; ↓ from the last row stays", () => {
    expect(gridMove(RECTS, 1, "ArrowUp")).toBe("field");
    expect(gridMove(RECTS, 5, "ArrowDown")).toBeNull();
  });
  test("↓ from the field is the first tile; no tiles is no move", () => {
    expect(gridMove(RECTS, -1, "ArrowDown")).toBe(0);
    expect(gridMove(RECTS, -1, "ArrowRight")).toBeNull();
    expect(gridMove([], -1, "ArrowDown")).toBeNull();
  });
});
