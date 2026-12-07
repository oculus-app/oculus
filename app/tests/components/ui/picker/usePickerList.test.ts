import { describe, expect, test } from "bun:test";
import {
  initialActive,
  pickerKey,
  pickerRows,
  queryActive,
  rankItem,
  stepActive,
  type PickerItem,
  type PickerRow,
} from "@/components/ui/picker/usePickerList";

const statuses: PickerItem[] = [
  { id: "planning", label: "Planning" },
  { id: "todo", label: "Todo" },
  { id: "doing", label: "In progress" },
  { id: "done", label: "Done" },
];

const labels = (rows: PickerRow[]) =>
  rows.map((r) => (r.kind === "item" ? r.item.label : r.kind === "create" ? `+${r.name}` : `#${r.section}`));

const key = (k: string, mods: Partial<Parameters<typeof pickerKey>[0]> = {}) => ({ key: k, ...mods });

describe("ranking", () => {
  const projects: PickerItem[] = [
    { id: "a", label: "Assignment 2 catch-up" },
    { id: "b", label: "MULT20015 exam revision", keywords: ["Quantum Computing"] },
    { id: "c", label: "Exam timetable" },
    { id: "d", label: "Reexamine notes" },
  ];

  test("a label's start, then a word's start, then a keyword, then anywhere", () => {
    expect(labels(pickerRows({ items: projects, query: "exam" }))).toEqual([
      "Exam timetable",
      "MULT20015 exam revision",
      "Reexamine notes",
    ]);
    expect(labels(pickerRows({ items: projects, query: "quant" }))).toEqual(["MULT20015 exam revision"]);
  });

  test("the matched part is marked for bolding, a keyword match is not", () => {
    expect(rankItem(projects[1], "exam")).toEqual({ tier: 1, match: { start: 10, end: 14 } });
    expect(rankItem(projects[1], "computing")).toEqual({ tier: 2, match: null });
    expect(rankItem(projects[3], "exam")).toEqual({ tier: 3, match: { start: 2, end: 6 } });
    expect(rankItem(projects[0], "zzz")).toBeNull();
  });

  test("case and extra spaces don't matter; ties keep the caller's order", () => {
    const items: PickerItem[] = [
      { id: "1", label: "Study b" },
      { id: "2", label: "Study a" },
    ];
    expect(labels(pickerRows({ items, query: "  STUDY " }))).toEqual(["Study b", "Study a"]);
  });

  test("with a query, headings drop and matches rank across sections", () => {
    const items: PickerItem[] = [
      { id: "1", label: "Read notes", section: "This subject" },
      { id: "2", label: "Notes review", section: "Others" },
    ];
    expect(labels(pickerRows({ items, query: "" }))).toEqual(["#This subject", "Read notes", "#Others", "Notes review"]);
    expect(labels(pickerRows({ items, query: "notes" }))).toEqual(["Notes review", "Read notes"]);
  });

  test("parsed rows come first whatever the query; filter off keeps every item", () => {
    const quick: PickerItem[] = [
      { id: "today", label: "Today", section: "Quick picks" },
      { id: "tomorrow", label: "Tomorrow", section: "Quick picks" },
    ];
    const parse = (q: string) => (q === "fri" ? [{ id: "2026-12-11", label: "Friday" }] : []);
    expect(labels(pickerRows({ items: quick, query: "fri", parse }))).toEqual(["Friday"]);
    expect(labels(pickerRows({ items: quick, query: "fri", parse, filter: false }))).toEqual([
      "Friday",
      "#Quick picks",
      "Today",
      "Tomorrow",
    ]);
    expect(labels(pickerRows({ items: quick, query: "to", parse: () => [{ id: "x", label: "Tomorrow" }] }))[0]).toBe("Tomorrow");
    expect(pickerRows({ items: quick, query: "", parse: () => [{ id: "x", label: "X" }] }).every((r) => r.kind !== "item" || !r.parsed)).toBe(true);
  });
});

describe("create", () => {
  const tags: PickerItem[] = [{ id: "1", label: "Exam" }, { id: "2", label: "Exam prep" }];

  test("offered last, only when no label equals the query", () => {
    expect(labels(pickerRows({ items: tags, query: "exa", creatable: true }))).toEqual(["Exam", "Exam prep", "+exa"]);
    expect(labels(pickerRows({ items: tags, query: " EXAM ", creatable: true }))).toEqual(["Exam", "Exam prep"]);
    expect(labels(pickerRows({ items: tags, query: "new  tag", creatable: true }))).toEqual(["+new tag"]);
  });

  test("never on an empty query or without onCreate", () => {
    expect(labels(pickerRows({ items: tags, query: "  ", creatable: true }))).toEqual(["Exam", "Exam prep"]);
    expect(labels(pickerRows({ items: tags, query: "new" }))).toEqual([]);
  });
});

describe("numbers", () => {
  test("the first nine items, only while the query is empty", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `${i}`, label: `Item ${i}` }));
    const rows = pickerRows({ items: many, query: "", numbered: true });
    expect(rows.map((r) => (r.kind === "item" ? r.number : null))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, undefined, undefined]);
    expect(pickerRows({ items: many, query: "item", numbered: true }).some((r) => r.kind === "item" && r.number)).toBe(false);
  });

  test("a digit picks its row with an empty query and types otherwise", () => {
    const rows = pickerRows({ items: statuses, query: "", numbered: true });
    const s = { query: "", rows, active: 0, multi: false, hasValue: true };
    expect(pickerKey(key("3"), s)).toEqual({ type: "pick", row: 2 });
    expect(pickerKey(key("7"), s)).toBeNull();
    expect(pickerKey(key("3", { metaKey: true }), s)).toBeNull();
    const typed = pickerRows({ items: statuses, query: "d", numbered: true });
    expect(pickerKey(key("3"), { ...s, query: "d", rows: typed })).toBeNull();
  });

  test("a disabled row keeps its number but its key picks nothing", () => {
    const items = [statuses[0], { ...statuses[1], disabled: "No Todo column on this board" }];
    const rows = pickerRows({ items, query: "", numbered: true });
    expect(pickerKey(key("2"), { query: "", rows, active: 0, multi: false, hasValue: false })).toEqual({ type: "stop" });
  });
});

describe("moving", () => {
  const rows = pickerRows({ items: statuses, query: "" });
  const s = { query: "", rows, active: 0, multi: false, hasValue: false };

  test("↑/↓, ⌃N/⌃P and Tab move, and wrap at both ends", () => {
    expect(pickerKey(key("ArrowDown"), s)).toEqual({ type: "move", to: 1 });
    expect(pickerKey(key("ArrowUp"), s)).toEqual({ type: "move", to: 3 });
    expect(pickerKey(key("n", { ctrlKey: true }), { ...s, active: 3 })).toEqual({ type: "move", to: 0 });
    expect(pickerKey(key("p", { ctrlKey: true }), { ...s, active: 2 })).toEqual({ type: "move", to: 1 });
    expect(pickerKey(key("Tab"), { ...s, active: 3 })).toEqual({ type: "move", to: 0 });
    expect(pickerKey(key("Tab", { shiftKey: true }), s)).toEqual({ type: "move", to: 3 });
  });

  test("headings and disabled rows are stepped over", () => {
    const items: PickerItem[] = [
      { id: "a", label: "A", section: "One" },
      { id: "b", label: "B", section: "Two", disabled: "Not here" },
      { id: "c", label: "C", section: "Two" },
    ];
    const r = pickerRows({ items, query: "" });
    expect(labels(r)).toEqual(["#One", "A", "#Two", "B", "C"]);
    expect(initialActive(r)).toBe(1);
    expect(stepActive(r, 1, 1)).toBe(4);
    expect(stepActive(r, 1, -1)).toBe(4);
  });

  test("a single picker opens on its value", () => {
    expect(initialActive(rows, "doing")).toBe(2);
    expect(initialActive(rows, "gone")).toBe(0);
    expect(initialActive([], null)).toBe(-1);
  });

  test("Enter picks the active row; with nothing to pick it is swallowed", () => {
    expect(pickerKey(key("Enter"), { ...s, active: 2 })).toEqual({ type: "pick", row: 2 });
    expect(pickerKey(key("Enter"), { ...s, rows: [], active: -1 })).toEqual({ type: "stop" });
    expect(pickerKey(key("Enter", { isComposing: true }), s)).toBeNull();
  });

  test("with filter off, a query that parses to nothing landable leaves no row active", () => {
    const parse = (q: string): PickerItem[] =>
      q === "fri" ? [{ id: "fri", label: "Friday" }] : q === "mon" ? [{ id: "mon", label: "Monday", disabled: "Too early" }] : [];
    const rowsFor = (query: string) => pickerRows({ items: statuses, query, parse, filter: false });
    expect(queryActive(rowsFor("fri"), "fri", false)).toBeNull();
    expect(queryActive(rowsFor("xyz"), "xyz", false)).toBe(-1);
    expect(queryActive(rowsFor("mon"), "mon", false)).toBe(-1);
    expect(queryActive(rowsFor(""), "", false)).toBeNull();
    expect(queryActive(pickerRows({ items: statuses, query: "do" }), "do")).toBeNull();
    // Enter picks nothing; the arrows step into the list from either end.
    const none = { query: "xyz", rows: rowsFor("xyz"), active: -1, multi: false, hasValue: false };
    expect(pickerKey(key("Enter"), none)).toEqual({ type: "stop" });
    expect(pickerKey(key("ArrowDown"), none)).toEqual({ type: "move", to: 0 });
    expect(pickerKey(key("ArrowUp"), none)).toEqual({ type: "move", to: 3 });
  });

  test("letters are left to the field", () => {
    expect(pickerKey(key("s"), s)).toBeNull();
    expect(pickerKey(key("j"), s)).toBeNull();
  });
});

describe("Esc and Backspace", () => {
  const rows = pickerRows({ items: statuses, query: "" });

  test("Esc clears a query first, then closes", () => {
    expect(pickerKey(key("Escape"), { query: "to", rows, active: 0, multi: false, hasValue: false })).toEqual({ type: "clear" });
    expect(pickerKey(key("Escape"), { query: "", rows, active: 0, multi: false, hasValue: false })).toEqual({ type: "close" });
  });

  test("Backspace on an empty multi query removes the last value, else edits the query", () => {
    const s = { query: "", rows, active: 0, multi: true, hasValue: true };
    expect(pickerKey(key("Backspace"), s)).toEqual({ type: "remove-last" });
    expect(pickerKey(key("Backspace"), { ...s, query: "a" })).toBeNull();
    expect(pickerKey(key("Backspace"), { ...s, hasValue: false })).toBeNull();
    expect(pickerKey(key("Backspace"), { ...s, multi: false })).toBeNull();
  });
});

describe("folded sections", () => {
  const items: PickerItem[] = [
    { id: "a", label: "Alpha" },
    { id: "z", label: "Zeta", section: "Archived" },
    { id: "y", label: "Ypsilon", section: "Archived" },
  ];

  test("folded behind a landable heading until opened; a query searches them", () => {
    const folded = pickerRows({ items, query: "", foldable: ["Archived"] });
    expect(labels(folded)).toEqual(["Alpha", "#Archived"]);
    expect(folded[1]).toMatchObject({ kind: "fold", count: 2, open: false });
    expect(stepActive(folded, 0, 1)).toBe(1);
    const open = pickerRows({ items, query: "", foldable: ["Archived"], unfolded: new Set(["Archived"]) });
    expect(labels(open)).toEqual(["Alpha", "#Archived", "Zeta", "Ypsilon"]);
    expect(labels(pickerRows({ items, query: "zet", foldable: ["Archived"] }))).toEqual(["Zeta"]);
  });
});

describe("search-only items", () => {
  const items = [
    { id: "status", label: "Status" },
    { id: "status:todo", label: "Todo", hint: "Status", searchOnly: true, section: "Values" },
  ];
  const ids = (query: string) => pickerRows({ items, query }).map((r) => (r.kind === "item" ? r.item.id : r.kind));

  test("are left out, heading and all, until a query matches them", () => {
    expect(ids("")).toEqual(["status"]);
    expect(ids("to")).toEqual(["status:todo"]);
    expect(ids("st")).toEqual(["status"]);
  });
});
