import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AFTER_COUNT, VIEW_NAV, dayLists, fmtUntil, type CalEvent } from "@/lib/planning/calendar";
import { pinDisplayLocale } from "@/lib/format/locale";

beforeAll(() => pinDisplayLocale("en-AU"));
afterAll(() => pinDisplayLocale(undefined));

/** Thu 15 Oct 2026 at a local clock time; `d` moves the day. */
const at = (h: number, m = 0, d = 0) => new Date(2026, 9, 15 + d, h, m);
const thursday = at(0);

function event(id: string, kind: CalEvent["kind"], start: Date, extra: Partial<CalEvent> = {}): CalEvent {
  return {
    id, kind, subjectId: 1, subjectCode: "COMP30027", title: id, start, end: null, allDay: false,
    location: null, url: null, description: null, lectureId: null, localId: null, localSource: null,
    taskId: null, projectId: null, projectName: null, calendarId: null, calendarName: null, calendarColor: null, ...extra,
  };
}
const cls = (id: string, start: Date, end: Date) => event(id, "class", start, { end });
const ids = (list: CalEvent[]) => list.map((e) => e.id);

describe("the Day view's side column", () => {
  const week = [
    cls("Lecture", at(12), at(13)),
    cls("Lab", at(14), at(16)),
    event("Quiz 9", "due", at(14, 10)),
    event("Problem Set 8", "due", at(14)),
    event("Q1", "task", at(12)),
    event("Study group", "note", at(18, 30)),
    event("Peer review opens", "due", at(0), { allDay: true }),
    event("Yesterday's quiz", "due", at(17, 0, -1)),
    event("Report", "due", at(23, 59, 1)),
    event("Grover", "task", at(23, 59, 1)),
    event("Write-up", "task", at(10, 0, 1)),
    event("Questions", "task", at(9, 0, 3)),
    event("Fifth", "due", at(9, 0, 5)),
    event("Next lab", "note", at(9, 0, 1)),
  ];

  test("due holds the day's deadlines and tasks: all day first, then by time, deadlines first at one minute", () => {
    const lists = dayLists(thursday, week, at(8));
    expect(ids(lists.due)).toEqual(["Peer review opens", "Q1", "Problem Set 8", "Quiz 9"]);
    expect(ids(lists.notes)).toEqual(["Study group"]);
    expect(ids(lists.classes)).toEqual(["Lecture", "Lab"]);
  });

  test("an item at 11:59pm is the day's; one at midnight is the next day's", () => {
    const late = event("Late", "due", at(23, 59));
    const midnight = event("Midnight", "due", at(0, 0, 1));
    const lists = dayLists(thursday, [late, midnight], at(8));
    expect(ids(lists.due)).toEqual(["Late"]);
    expect(ids(lists.after)).toEqual(["Midnight"]);
  });

  test("after this day lists the next four deadlines and tasks from the next midnight, notes and classes left out", () => {
    const lists = dayLists(thursday, week, at(8));
    expect(lists.after).toHaveLength(AFTER_COUNT);
    expect(ids(lists.after)).toEqual(["Write-up", "Report", "Grover", "Questions"]);
  });

  test("up next is today's next class to start, not the one in progress", () => {
    expect(dayLists(thursday, week, at(8, 50)).upNext?.id).toBe("Lecture");
    expect(dayLists(thursday, week, at(12, 30)).upNext?.id).toBe("Lab");
  });

  test("up next is empty once nothing is left today, on another day, and for a class after midnight", () => {
    const night = [...week, cls("Early tomorrow", at(0, 30, 1), at(1, 30, 1))];
    expect(dayLists(thursday, night, at(16, 30)).upNext).toBeNull();
    expect(dayLists(thursday, night, at(23, 50)).upNext).toBeNull();
    // Viewing tomorrow from tonight: not today, so no Up next yet.
    expect(dayLists(at(0, 0, 1), night, at(23, 50)).upNext).toBeNull();
    // After midnight the next day is today, and its class is next.
    expect(dayLists(at(0, 0, 1), night, at(0, 5, 1)).upNext?.id).toBe("Early tomorrow");
  });

  test("an all-day class is a notice for the strip, not a class to count or come next", () => {
    const notice = event("Peer review", "class", at(0), { allDay: true });
    const lists = dayLists(thursday, [notice], at(0, 0));
    expect(lists.classes).toEqual([]);
    expect(lists.upNext).toBeNull();
  });

  test("a class running past midnight belongs to the day it starts", () => {
    const late = cls("Night shift", at(23), at(2, 0, 1));
    expect(ids(dayLists(thursday, [late], at(8)).classes)).toEqual(["Night shift"]);
    expect(dayLists(at(0, 0, 1), [late], at(0, 30, 1)).classes).toEqual([]);
  });

  test("an empty day has empty lists and still looks ahead", () => {
    const lists = dayLists(at(0, 0, -3), week, at(8));
    expect([...lists.classes, ...lists.due, ...lists.notes]).toEqual([]);
    expect(lists.upNext).toBeNull();
    expect(ids(lists.after)).toEqual(["Yesterday's quiz", "Peer review opens", "Q1", "Problem Set 8"]);
  });

  test("the wait reads in hours and minutes", () => {
    expect(fmtUntil(at(10), at(8, 50))).toBe("1 h 10 min");
    expect(fmtUntil(at(10), at(9, 15))).toBe("45 min");
    expect(fmtUntil(at(10), at(8))).toBe("2 h");
    expect(fmtUntil(at(10), at(11))).toBe("0 min");
  });
});

describe("the Day view's navigation", () => {
  const nav = VIEW_NAV.day;

  test("steps one day and names the full date", () => {
    expect(nav.step!(at(15, 30), 1)).toEqual(at(0, 0, 1));
    expect(nav.step!(at(15, 30), -1)).toEqual(at(0, 0, -1));
    expect(nav.period(thursday)).toBe("Thursday 15 October 2026");
  });

  test("its range is the day, midnight to midnight", () => {
    expect(nav.range(at(15, 30), at(8))).toEqual([thursday.getTime(), at(0, 0, 1).getTime()]);
  });
});

describe("imported events in the side column", () => {
  test("are listed on their own and are never a class or Up next", () => {
    const shift = event("Shift", "external", at(17), { end: at(21), subjectId: -2, calendarId: 1, calendarName: "Work", calendarColor: "amber" });
    const lists = dayLists(thursday, [cls("Lab", at(14), at(16)), shift], at(15));
    expect(ids(lists.classes)).toEqual(["Lab"]);
    expect(ids(lists.external)).toEqual(["Shift"]);
    expect(lists.upNext).toBeNull();
  });
});
