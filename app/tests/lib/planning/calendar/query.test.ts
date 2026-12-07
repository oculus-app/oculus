import { describe, expect, test } from "bun:test";
import {
  foldMonthDay,
  eventColor,
  instantFill,
  isPast,
  isUpcoming,
  upcomingEvents,
  type CalEvent,
  type CalKind,
} from "@/lib/planning/calendar";

const at = (dayOffset: number, hour: number, minute = 0) =>
  new Date(2026, 9, 14 + dayOffset, hour, minute);

function makeEvent(
  id: string,
  kind: CalKind,
  start: Date,
  end: Date | null = null,
  overrides: Partial<CalEvent> = {},
): CalEvent {
  return {
    id,
    title: id,
    kind,
    subjectId: 1,
    subjectCode: "COMP30027",
    start,
    end,
    allDay: false,
    location: null,
    url: null,
    description: null,
    lectureId: null,
    localId: null,
    localSource: null,
    taskId: null,
    projectId: null,
    projectName: null,
    calendarId: null,
    calendarName: null,
    calendarColor: null,
    ...overrides,
  };
}

describe("instantFill", () => {
  test("uses strong fill for deadlines and quiet fill for self-imposed instants", () => {
    expect(instantFill({ kind: "due" })).toBe("var(--tone-fill-strong)");
    expect(instantFill({ kind: "note" })).toBe("var(--tone-fill-quiet)");
    expect(instantFill({ kind: "task" })).toBe("var(--tone-fill-quiet)");
    expect(instantFill({ kind: "external" })).toBe("var(--tone-fill-ext)");
  });
});

describe("eventColor", () => {
  test("an imported event takes its calendar's tag colour, any other its subject's", () => {
    const colors = new Map([[1, "#5e6ad2"]]);
    expect(eventColor({ subjectId: 1, calendarColor: null }, colors)).toBe("#5e6ad2");
    expect(eventColor({ subjectId: -2, calendarColor: "teal" }, colors)).toBe("var(--color-tag-teal)");
    expect(eventColor({ subjectId: -2, calendarColor: "chartreuse" }, colors)).toBe("var(--color-tag-slate)");
  });
});

describe("isPast and upcomingEvents", () => {
  test("keeps an event running across midnight until it ends", () => {
    const overnight = makeEvent("Overnight lab", "class", at(-1, 23, 0), at(0, 1, 0));

    // In progress at 00:30 today: still upcoming and not past.
    const during = at(0, 0, 30);
    expect(isUpcoming(overnight, during)).toBe(true);
    expect(isPast(overnight, during)).toBe(false);

    // At and after its 01:00 end: dropped from Upcoming.
    expect(isUpcoming(overnight, at(0, 1, 0))).toBe(false);
    expect(isUpcoming(overnight, at(0, 1, 5))).toBe(false);
    expect(isPast(overnight, at(0, 1, 5))).toBe(true);
  });

  test("keeps an all-day event today active and drops yesterday's", () => {
    const allDayToday = makeEvent("Peer review opens", "class", at(0, 0, 0), null, {
      allDay: true,
    });
    const allDayYesterday = makeEvent("Yesterday notice", "note", at(-1, 0, 0), null, {
      allDay: true,
    });
    // Yesterday and today: the end is the exclusive midnight after its last day.
    const multiDayAllDay = makeEvent("Conference", "note", at(-1, 0, 0), at(1, 0, 0), {
      allDay: true,
    });
    const endedLastNight = makeEvent("Workshop", "note", at(-1, 0, 0), at(0, 0, 0), {
      allDay: true,
    });

    const afternoon = at(0, 14, 30);
    expect(isUpcoming(allDayToday, afternoon)).toBe(true);
    expect(isPast(allDayToday, afternoon)).toBe(false);

    expect(isUpcoming(multiDayAllDay, afternoon)).toBe(true);
    expect(isPast(multiDayAllDay, afternoon)).toBe(false);

    expect(isUpcoming(allDayYesterday, afternoon)).toBe(false);
    expect(isPast(allDayYesterday, afternoon)).toBe(true);

    expect(isUpcoming(endedLastNight, afternoon)).toBe(false);
    expect(isPast(endedLastNight, afternoon)).toBe(true);
  });

  test("filters a mixed day consistently with today's completed events kept", () => {
    const now = at(0, 0, 30);
    const yesterdayClass = makeEvent("Yesterday class", "class", at(-1, 10, 0), at(-1, 11, 0));
    const yesterdayDue = makeEvent("Yesterday due", "due", at(-1, 23, 59));
    const acrossMidnight = makeEvent("Across midnight", "class", at(-1, 23, 0), at(0, 1, 0));
    const allDayToday = makeEvent("All-day today", "note", at(0, 0, 0), null, { allDay: true });
    const earlierToday = makeEvent("Early class", "class", at(0, 0, 5), at(0, 0, 20));
    const tomorrowDue = makeEvent("Tomorrow due", "due", at(1, 17, 0));

    const kept = upcomingEvents(
      [yesterdayClass, yesterdayDue, acrossMidnight, allDayToday, earlierToday, tomorrowDue],
      now,
    );
    expect(kept.map((e) => e.id)).toEqual([
      "Across midnight",
      "All-day today",
      "Early class",
      "Tomorrow due",
    ]);
    expect(isPast(earlierToday, now)).toBe(true);
    expect(isPast(acrossMidnight, now)).toBe(false);
  });
});

describe("foldMonthDay", () => {
  test("folds same-minute instants loudest first while keeping classes and distinct times separate", () => {
    const events = [
      makeEvent("Check-in", "class", at(0, 10, 45), at(0, 11, 0)),
      makeEvent("Lecture", "class", at(0, 11, 0), at(0, 12, 0)),
      makeEvent("Write report", "task", at(0, 23, 59)),
      makeEvent("Note to submit", "note", at(0, 23, 59)),
      makeEvent("Project 2: report", "due", at(0, 23, 59)),
      makeEvent("Q3 iterations", "task", at(0, 23, 59)),
      makeEvent("Questions 5-8", "task", at(0, 23, 59)),
    ];

    const chips = foldMonthDay(events);
    expect(chips).toHaveLength(3);
    expect(chips[0].events.map((e) => e.id)).toEqual(["Check-in"]);
    expect(chips[1].events.map((e) => e.id)).toEqual(["Lecture"]);
    expect(chips[2].events.map((e) => e.id)).toEqual([
      "Project 2: report",
      "Q3 iterations",
      "Questions 5-8",
      "Write report",
      "Note to submit",
    ]);
  });

  test("keeps all-day events and single instants unfolded", () => {
    const events = [
      makeEvent("All-day A", "note", at(0, 0, 0), null, { allDay: true }),
      makeEvent("All-day B", "note", at(0, 0, 0), null, { allDay: true }),
      makeEvent("Midnight task", "task", at(0, 0, 0)),
      makeEvent("Noon note", "note", at(0, 12, 0)),
    ];

    const chips = foldMonthDay(events);
    expect(chips).toHaveLength(4);
    expect(chips.map((c) => c.key)).toEqual([
      "All-day A",
      "All-day B",
      "Midnight task",
      "Noon note",
    ]);
  });
});
