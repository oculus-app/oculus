import { expect, test } from "bun:test";
import { dueLabel } from "@/lib/format/dueLabel";

// Saturday 5 December 2026, mid-afternoon.
const now = new Date(2026, 11, 5, 15);
const at = (day: number, h = 23, m = 59, month = 11, year = 2026) => new Date(year, month, day, h, m).getTime();

test("near days read as words, the rest of the week with its weekday, later as a date", () => {
  expect(dueLabel(at(5), now).text).toBe("Today");
  expect(dueLabel(at(6), now).text).toBe("Tomorrow");
  expect(dueLabel(at(4), now).text).toBe("Yesterday");
  // Word order follows the locale; the weekday is there within a week, not after.
  expect(dueLabel(at(8), now).text).toMatch(/Tue/);
  expect(dueLabel(at(8), now).text).toMatch(/Dec/);
  expect(dueLabel(at(13), now).text).not.toMatch(/Sun/);
  expect(dueLabel(at(13), now).text).toMatch(/13/);
  expect(dueLabel(at(13), now).text).not.toContain("2026");
  expect(dueLabel(at(8, 23, 59, 0, 2027), now).text).toContain("2027");
});

test("the clock time shows only when it is not the default 23:59", () => {
  expect(dueLabel(at(6), now).text).toBe("Tomorrow");
  expect(dueLabel(at(6, 17, 0), now).text).toMatch(/^Tomorrow, 5:00/);
  expect(dueLabel(at(13, 9, 30), now).text).toMatch(/9:30/);
});

test("overdue once past, soon from now to seven days out, later after", () => {
  expect(dueLabel(at(4), now).tone).toBe("overdue");
  expect(dueLabel(at(5, 9, 0), now).tone).toBe("overdue");
  expect(dueLabel(at(5), now).tone).toBe("soon");
  expect(dueLabel(at(12), now).tone).toBe("soon");
  expect(dueLabel(at(13), now).tone).toBe("later");
});

test("time: false leaves the clock off, for a cell too narrow for it", () => {
  expect(dueLabel(at(6, 12, 0), now, { time: false }).text).toBe("Tomorrow");
  expect(dueLabel(at(13, 9, 30), now, { time: false }).text).not.toMatch(/9:30/);
  expect(dueLabel(at(6, 12, 0), now, { time: false }).tone).toBe("soon");
});
