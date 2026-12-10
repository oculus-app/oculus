import { describe, expect, test } from "bun:test";
import type { Subject } from "@/lib/db";
import { splitByTerm, termCount, termsByCode } from "@/lib/search/contentTerms";

const subject = (code: string, term_name: string | null, term_sort: string | null, is_current = false) =>
  ({ id: 1, code, name: code, term_name, term_sort, is_current }) as Subject;

const SUBJECTS = [
  subject("MAST10006", "Semester 2, 2026", "2026-07", true),
  subject("COMP10001", "Semester 2, 2026", "2026-07", true),
  subject("MAST10005", "Semester 1, 2026", "2026-02"),
  subject("MAST10007", "Semester 2, 2025", "2025-07"),
  subject("SCIE10005", "Summer, 2025", "2025-01"),
];
const terms = termsByCode(SUBJECTS);
const row = (id: string, subject: string | null) => ({ id, subject });

describe("splitByTerm", () => {
  test("this term first, then the term before, the rest folded; relevance order kept inside a term", () => {
    const rows = [row("a", "MAST10005"), row("b", "MAST10006"), row("c", "MAST10007"), row("d", "COMP10001"), row("e", "SCIE10005"), row("f", "MAST10006")];
    const { open, earlier } = splitByTerm(rows, (r) => r.subject, terms);
    expect(open.map((b) => b.term.name)).toEqual(["Semester 2, 2026", "Semester 1, 2026"]);
    expect(open[0].rows.map((r) => r.id)).toEqual(["b", "d", "f"]);
    expect(earlier.map((b) => b.term.name)).toEqual(["Semester 2, 2025", "Summer, 2025"]);
  });

  test("tags the current term and the newest past one, from the whole library", () => {
    expect(terms.get("MAST10006")?.tag).toBe("this term");
    expect(terms.get("MAST10005")?.tag).toBe("last term");
    expect(terms.get("MAST10007")?.tag).toBeNull();
  });

  test("a row with no known subject goes last under No term", () => {
    const { open, earlier } = splitByTerm([row("x", null), row("y", "MAST10006"), row("z", "GONE")], (r) => r.subject, terms);
    expect(open.map((b) => b.term.name)).toEqual(["Semester 2, 2026", "No term"]);
    expect(open[1].rows.map((r) => r.id)).toEqual(["x", "z"]);
    expect(earlier).toEqual([]);
  });

  test("counts the terms the hits span", () => {
    expect(termCount(["MAST10006", "COMP10001", "MAST10005", null], terms)).toBe(3);
    expect(termCount([], terms)).toBe(0);
  });
});
