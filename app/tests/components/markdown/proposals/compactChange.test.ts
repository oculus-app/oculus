import { afterAll, describe, expect, test } from "bun:test";

// Card components reach modules that listen on `window` and `document` at load.
const globals = globalThis as { window?: unknown; document?: unknown };
const stubbed = (["window", "document"] as const).filter((k) => !(k in globals));
for (const k of stubbed) globals[k] = Object.assign(new EventTarget(), { documentElement: { style: {} } });
afterAll(() => {
  for (const k of stubbed) delete globals[k];
});
const { compactParts, dateRange } = await import("@/components/markdown/openui/proposals/CompactChange");
const { displayValue } = await import("@/components/markdown/openui/proposals/ProposalParts");
const { displayLocale } = await import("@/lib/format/locale");
const { fmtTime } = await import("@/lib/format/format");

/** This year, since a label names any other year. */
const Y = new Date().getFullYear();
const NOW = new Date(Y, 11, 7);
/** A local wall time as the database stores it (naive UTC). */
const stored = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const at = (day: number, h = 23, m = 59, month = 11) => stored(new Date(Y, month, day, h, m));
const dayMonth = (d: Date) => d.toLocaleDateString(displayLocale, { day: "numeric", month: "short" });
const dayOnly = (d: Date) => d.toLocaleDateString(displayLocale, { day: "numeric" });

describe("the compact line's wording", () => {
  test("a date-only change: the old side drops the month the new side repeats", () => {
    const row = { id: 1, from: { due: at(9) }, to: { due: at(16) } };
    expect(compactParts(row, { due: at(16) }, NOW)).toEqual([
      { key: "due", type: "date", label: "Due", from: dayOnly(new Date(Y, 11, 9)), to: dayMonth(new Date(Y, 11, 16)), shift: "+7 days" },
    ]);
  });

  test("across months both sides keep theirs; a real time shows, 23:59 never does", () => {
    expect(dateRange(at(28, 23, 59, 10), at(5), NOW)).toEqual([dayMonth(new Date(Y, 10, 28)), dayMonth(new Date(Y, 11, 5))]);
    const nine = new Date(Y, 11, 9, 9, 0);
    expect(dateRange(at(9, 9, 0), at(16), NOW)).toEqual([`${dayMonth(nine)}, ${fmtTime(nine.getTime())}`, dayMonth(new Date(Y, 11, 16))]);
    expect(dateRange(`${Y}-12-09`, `${Y}-12-16`, NOW)).toEqual([dayOnly(new Date(Y, 11, 9)), dayMonth(new Date(Y, 11, 16))]);
  });

  test("a tag-only change: added and removed tags, no field label", () => {
    const row = { id: 1, from: { tags: ["Study", "Exam"] }, to: { tags: ["Study", "Assignment"] } };
    expect(compactParts(row, { tags: ["Study", "Assignment"] }, NOW)).toEqual([
      { key: "+tags:Assignment", type: "added", label: "Tags", value: "Assignment" },
      { key: "-tags:Exam", type: "removed", label: "Tags", value: "Exam" },
    ]);
  });

  test("a mixed change keeps the agent's field order; long fields only say they changed", () => {
    const row = { id: 1, from: { due: at(13), tags: [], column: "todo", body: "Old" }, to: { due: at(20), tags: ["Assignment"], column: "done", body: "New" } };
    const parts = compactParts(row, { due: at(20), tags: ["Assignment"], column: "done", body: "New" }, NOW);
    expect(parts.map((p) => p.type)).toEqual(["date", "added", "value", "long"]);
    expect(parts[2]).toEqual({ key: "column", type: "value", label: "Column", from: "todo", to: "done" });
    expect(parts[3]).toEqual({ key: "body", type: "long", label: "Description" });
  });

  test("the full rows leave the pickers' 23:59 out too", () => {
    expect(displayValue(at(16), "due")).toBe(dayMonth(new Date(Y, 11, 16)));
    const nine = new Date(Y, 11, 16, 9, 0);
    expect(displayValue(at(16, 9, 0), "due")).toContain(fmtTime(nine.getTime()));
  });
});
