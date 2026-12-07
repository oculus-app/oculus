import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DEFAULT_TIME, PICK_DATE, REMOVE_DATE, dateOfId, parseDate, parsedPick, quickPicks } from "@/components/ui/picker/datePicks";
import { pinDisplayLocale } from "@/lib/format/locale";

// The app's usual zone, so the DST cases are Melbourne's.
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Australia/Melbourne";
  pinDisplayLocale("en-AU");
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  pinDisplayLocale(undefined);
});

const DUE = DEFAULT_TIME.end;
// Friday 4 December 2026, 3 pm.
const fri = () => new Date(2026, 11, 4, 15);
/** The parse as local "YYYY-MM-DD HH:MM", or null. */
function read(text: string, now = fri(), time = DUE): string | null {
  const d = parseDate(text, now, time);
  if (!d) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

describe("parseDate", () => {
  test("words for near days, at the default time", () => {
    expect(read("today")).toBe("2026-12-04 23:59");
    expect(read("tomorrow")).toBe("2026-12-05 23:59");
    expect(read("tmr")).toBe("2026-12-05 23:59");
    expect(read("Tomorrow", fri(), DEFAULT_TIME.start)).toBe("2026-12-05 09:00");
    expect(read("yesterday")).toBeNull();
  });

  test("a bare weekday is the next one strictly after today", () => {
    expect(read("fri")).toBe("2026-12-11 23:59");
    expect(read("friday")).toBe("2026-12-11 23:59");
    expect(read("sat")).toBe("2026-12-05 23:59");
    expect(read("mon")).toBe("2026-12-07 23:59");
    expect(read("thurs")).toBe("2026-12-10 23:59");
    expect(read("weds")).toBe("2026-12-09 23:59");
    expect(read("th")).toBe("2026-12-10 23:59");
    // Two weekdays start with "t" and "s".
    expect(read("t")).toBeNull();
    expect(read("s")).toBeNull();
  });

  test("this counts today; next is the day in next week", () => {
    expect(read("this fri")).toBe("2026-12-04 23:59");
    expect(read("this thu")).toBe("2026-12-10 23:59");
    expect(read("next mon")).toBe("2026-12-07 23:59");
    expect(read("next fri")).toBe("2026-12-11 23:59");
    // From a Monday, next Friday is not this week's.
    expect(read("next fri", new Date(2026, 11, 7, 10))).toBe("2026-12-18 23:59");
    expect(read("fri", new Date(2026, 11, 7, 10))).toBe("2026-12-11 23:59");
  });

  test("day and month either way round, the next occurrence, an optional year", () => {
    expect(read("12 dec")).toBe("2026-12-12 23:59");
    expect(read("dec 12")).toBe("2026-12-12 23:59");
    expect(read("12 december")).toBe("2026-12-12 23:59");
    expect(read("12th Dec")).toBe("2026-12-12 23:59");
    expect(read("12/12")).toBe("2026-12-12 23:59");
    // Today stays today; a day gone this year is next year's.
    expect(read("4 dec")).toBe("2026-12-04 23:59");
    expect(read("3 dec")).toBe("2027-12-03 23:59");
    expect(read("3/4")).toBe("2027-04-03 23:59");
    expect(read("12 dec 2027")).toBe("2027-12-12 23:59");
    expect(read("december 12, 2027")).toBe("2027-12-12 23:59");
    expect(read("12/12/27")).toBe("2027-12-12 23:59");
    expect(read("2027-01-05")).toBe("2027-01-05 23:59");
    expect(read("fri 11 dec")).toBe("2026-12-11 23:59");
  });

  test("a day the month lacks is nothing; 29 Feb waits for a leap year", () => {
    expect(read("31 feb")).toBeNull();
    expect(read("31/4")).toBeNull();
    expect(read("29 feb")).toBe("2028-02-29 23:59");
    expect(read("29 feb 2027")).toBeNull();
  });

  test("spans, next week, end of week and month", () => {
    expect(read("in 3 days")).toBe("2026-12-07 23:59");
    expect(read("in 1 day")).toBe("2026-12-05 23:59");
    expect(read("in 2 weeks")).toBe("2026-12-18 23:59");
    expect(read("in a week")).toBe("2026-12-11 23:59");
    expect(read("3d")).toBe("2026-12-07 23:59");
    expect(read("in 1 month")).toBe("2027-01-04 23:59");
    expect(read("next week")).toBe("2026-12-07 23:59");
    expect(read("end of week")).toBe("2026-12-06 23:59");
    expect(read("end of this week")).toBe("2026-12-06 23:59");
    expect(read("end of month")).toBe("2026-12-31 23:59");
  });

  test("a month on from the 31st is the month's last day", () => {
    expect(read("in 1 month", new Date(2027, 0, 31, 9))).toBe("2027-02-28 23:59");
    expect(read("end of month", new Date(2028, 1, 3, 9))).toBe("2028-02-29 23:59");
  });

  test("a year boundary", () => {
    const nye = new Date(2026, 11, 31, 20);
    expect(read("tomorrow", nye)).toBe("2027-01-01 23:59");
    expect(read("fri", nye)).toBe("2027-01-01 23:59");
    expect(read("next week", nye)).toBe("2027-01-04 23:59");
    expect(read("end of week", nye)).toBe("2027-01-03 23:59");
    expect(read("in 3 days", nye)).toBe("2027-01-03 23:59");
    expect(read("2 jan", nye)).toBe("2027-01-02 23:59");
    expect(read("31 dec", nye)).toBe("2026-12-31 23:59");
  });

  test("a clock time after or before any of them", () => {
    expect(read("fri 5pm")).toBe("2026-12-11 17:00");
    expect(read("fri at 5:30pm")).toBe("2026-12-11 17:30");
    expect(read("12 dec 5pm")).toBe("2026-12-12 17:00");
    expect(read("12 dec 15:30")).toBe("2026-12-12 15:30");
    expect(read("tomorrow noon")).toBe("2026-12-05 12:00");
    expect(read("5pm tomorrow")).toBe("2026-12-05 17:00");
    expect(read("in 3 days 9am")).toBe("2026-12-07 09:00");
    expect(read("tomorrow 12am")).toBe("2026-12-05 00:00");
    // Midnight is the end of the day named, as a deadline means it.
    expect(read("fri midnight")).toBe("2026-12-11 23:59");
    expect(read("fri 13pm")).toBeNull();
    expect(read("fri 25:00")).toBeNull();
  });

  test("a bare time is today, or tomorrow once it has passed", () => {
    expect(read("5pm")).toBe("2026-12-04 17:00");
    expect(read("at 5pm")).toBe("2026-12-04 17:00");
    expect(read("9am")).toBe("2026-12-05 09:00");
    expect(read("15:00")).toBe("2026-12-05 15:00");
    expect(read("noon")).toBe("2026-12-05 12:00");
  });

  test("garbage is nothing", () => {
    for (const text of ["", "   ", "asdf", "12", "dec", "next", "in days", "fri banana", "13/13", "12 dec 5", "this week"]) {
      expect(parseDate(text, fri(), DUE)).toBeNull();
    }
  });

  test("results are local wall-clock times across Melbourne's DST changes", () => {
    // Clocks go forward at 2 am on Sunday 4 October 2026.
    const sat = new Date(2026, 9, 3, 10);
    const sun = parseDate("tomorrow", sat, DUE)!;
    expect([sun.getDate(), sun.getHours(), sun.getMinutes()]).toEqual([4, 23, 59]);
    const mon = parseDate("in 2 days", sat, DEFAULT_TIME.start)!;
    expect([mon.getDate(), mon.getHours()]).toEqual([5, 9]);
    // 47 wall-clock hours, but 46 elapsed: the day is calendar, not 24h steps.
    expect((mon.getTime() - sat.getTime()) / 3_600_000).toBe(46);
    // 2:30 am does not exist that day: it lands an hour later.
    expect(parseDate("tomorrow 2:30am", sat, DUE)!.getHours()).toBe(3);
    // Clocks go back at 3 am on Sunday 5 April 2026.
    const back = parseDate("sun 5pm", new Date(2026, 3, 3, 12), DUE)!;
    expect([back.getDate(), back.getHours()]).toEqual([5, 17]);
    expect(back.toISOString()).toBe("2026-04-05T07:00:00.000Z");
  });
});

describe("quickPicks", () => {
  test("today, tomorrow, end of this week, next week, with their dates, then pick and remove", () => {
    const items = quickPicks("due", fri(), { hasValue: true });
    // en-AU puts a comma after the weekday.
    expect(items.map((i) => [i.label, i.hint?.replace(",", "")])).toEqual([
      ["Today", "Fri 4 Dec"],
      ["Tomorrow", "Sat 5 Dec"],
      ["End of this week", "Sun 6 Dec"],
      ["Next week", "Mon 7 Dec"],
      ["Pick a date…", undefined],
      ["Remove due date", undefined],
    ]);
    expect(items[5]).toMatchObject({ id: REMOVE_DATE, tone: "danger" });
    expect(items[4].id).toBe(PICK_DATE);
    expect(dateOfId(items[0].id)!.getHours()).toBe(23);
  });

  test("a start takes the morning; no value, no Remove", () => {
    const items = quickPicks("start", fri(), { hasValue: false });
    expect(items.map((i) => i.label)).not.toContain("Remove start date");
    expect(dateOfId(items[1].id)!.getHours()).toBe(9);
  });

  test("a due date on or before the start, or a start after the due date, is disabled with why", () => {
    const start = new Date(2026, 11, 6, 9).getTime();
    const due = quickPicks("due", fri(), { hasValue: false, other: start });
    expect(due.map((i) => !!i.disabled)).toEqual([true, true, false, false, false]);
    expect(due[0].disabled).toBe("On or before the start");
    const dueAt = new Date(2026, 11, 5, 23, 59).getTime();
    const starts = quickPicks("start", fri(), { hasValue: false, other: dueAt });
    expect(starts.map((i) => !!i.disabled)).toEqual([false, false, true, true, false]);
    expect(starts[2].disabled).toBe("On or after the due date");
  });
});

describe("parsedPick", () => {
  test("names the day and gives its date and time", () => {
    expect(parsedPick("fri", "due", fri())).toEqual([{ id: expect.stringMatching(/^date:/), label: "Friday", hint: "11 Dec, 11:59 pm", disabled: undefined }]);
    expect(parsedPick("tmr 5pm", "due", fri())[0]).toMatchObject({ label: "Tomorrow", hint: "5 Dec, 5:00 pm" });
    expect(parsedPick("12 dec 2027", "due", fri())[0].hint).toBe("12 Dec 2027, 11:59 pm");
  });

  test("says when it can't read the text, and nothing for no text", () => {
    expect(parsedPick("", "due", fri())).toEqual([]);
    expect(parsedPick("soon", "due", fri())[0]).toMatchObject({ label: "“soon”", disabled: "Not a date this reads" });
  });

  test("a typed date that breaks the start rule is disabled", () => {
    const start = new Date(2026, 11, 20, 9).getTime();
    expect(parsedPick("fri", "due", fri(), start)[0].disabled).toMatch(/^On or before the start/);
  });
});
