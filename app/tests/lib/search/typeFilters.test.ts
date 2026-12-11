import { describe, expect, test } from "bun:test";
import {
  compareDue,
  docChip,
  docStatus,
  dueBucket,
  hasChoices,
  narrow,
  NO_CHOICES,
  parseDue,
  type Narrowable,
} from "@/lib/search/typeFilters";

const NOW = Date.parse("2026-09-20T00:00:00Z");
const day = (n: number) => new Date(NOW + n * 86_400_000);

describe("due buckets", () => {
  test("past, within a week, later, none", () => {
    expect(dueBucket(day(-1), NOW)).toBe("overdue");
    expect(dueBucket(day(3), NOW)).toBe("week");
    expect(dueBucket(day(30), NOW)).toBe("later");
    expect(dueBucket(null, NOW)).toBe("none");
  });
});

describe("assignment status and chip", () => {
  test("submitted beats closed beats to do", () => {
    expect(docStatus({ due: null, lock: day(-1), submitted: true }, NOW)).toBe("submitted");
    expect(docStatus({ due: null, lock: day(-1), submitted: false }, NOW)).toBe("closed");
    expect(docStatus({ due: day(-2), lock: null, submitted: false }, NOW)).toBe("todo");
  });
  test("the chip says it in words", () => {
    expect(docChip({ due: day(-2), lock: null, submitted: false }, NOW)).toEqual({ text: "Overdue", tone: "bad" });
    expect(docChip({ due: day(2), lock: null, submitted: false }, NOW)).toEqual({ text: "Due soon", tone: "warn" });
    expect(docChip({ due: day(20), lock: null, submitted: false }, NOW)).toEqual({ text: "To do", tone: "plain" });
    expect(docChip({ due: day(2), lock: null, submitted: true }, NOW)).toEqual({ text: "Submitted", tone: "ok" });
  });
});

describe("compareDue", () => {
  test("coming first, soonest first; then the past, newest first; undated last", () => {
    const dates = [null, day(-10), day(5), day(-2), day(1)];
    const sorted = [...dates].sort((a, b) => compareDue(a, b, NOW));
    expect(sorted).toEqual([day(1), day(5), day(-2), day(-10), null]);
  });
});

describe("parseDue", () => {
  test("reads a stored date and refuses nonsense", () => {
    expect(parseDue(null)).toBeNull();
    expect(parseDue("nonsense")).toBeNull();
    expect(parseDue("2026-09-26T13:59:00Z")?.getTime()).toBe(Date.parse("2026-09-26T13:59:00Z"));
  });
});

describe("narrow", () => {
  const row = (title: string, code: string, due: Date | null, status: string, extra?: string): Narrowable => ({
    title, code, due, status, extra,
  });
  const rows = [
    row("Assignment 4", "MAST10006_2026_SM2", day(3), "todo"),
    row("Project 2 checklist", "COMP10001_2026_SM2", day(-4), "todo"),
    row("Report", "SCIE10005_2026_SM2", null, "submitted", "Cleaner energy"),
  ];
  test("no choices and no words keep every row", () => {
    expect(narrow(rows, "", NO_CHOICES, NOW)).toHaveLength(3);
    expect(hasChoices(NO_CHOICES)).toBe(false);
  });
  test("every typed word must match, by title, extra words or subject code", () => {
    expect(narrow(rows, "assign 4", NO_CHOICES, NOW)).toHaveLength(1);
    expect(narrow(rows, "comp10001", NO_CHOICES, NOW)).toHaveLength(1);
    expect(narrow(rows, "cleaner", NO_CHOICES, NOW)).toHaveLength(1);
    expect(narrow(rows, "quizz 9", NO_CHOICES, NOW)).toHaveLength(0);
  });
  test("each pill with something chosen narrows, and they combine", () => {
    const c = { ...NO_CHOICES, status: new Set(["todo"]) };
    expect(narrow(rows, "", c, NOW)).toHaveLength(2);
    expect(narrow(rows, "", { ...c, due: new Set(["overdue"]) }, NOW).map((r) => r.title)).toEqual(["Project 2 checklist"]);
    expect(narrow(rows, "", { ...NO_CHOICES, due: new Set(["none"]) }, NOW).map((r) => r.title)).toEqual(["Report"]);
    expect(narrow(rows, "", { ...NO_CHOICES, subjects: new Set(["MAST10006_2026_SM2"]) }, NOW)).toHaveLength(1);
  });
});
