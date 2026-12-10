import { describe, expect, test } from "bun:test";
import {
  briefLine,
  classesLeftToday,
  nextExam,
  suggestions,
  type DueSubject,
} from "@/lib/activity/homeBrief";
import { heatLevel, weekColumns } from "@/lib/activity/usage";
import { dueBySubject } from "@/lib/revision/due";
import type { CalEvent } from "@/lib/planning/calendar";
import type { RevisionItem } from "@/lib/revision";

// Thursday 10 December 2026, 09:35 local.
const NOW = new Date(2026, 11, 10, 9, 35);

function ev(over: Partial<CalEvent> & Pick<CalEvent, "title" | "start">): CalEvent {
  return {
    id: over.title,
    kind: "class",
    subjectId: 101,
    subjectCode: "FNCE10002",
    end: over.end ?? new Date(over.start.getTime() + 3_600_000),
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
    ...over,
  };
}

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

const morningClass = ev({ title: "Rev Day 4: Topic 2 Practice", start: at(10, 10) });
const afternoonLecture = ev({ title: "Lecture 23", start: at(10, 14, 15), subjectId: 102, subjectCode: "MAST30001" });
const pastClass = ev({ title: "Early tutorial", start: at(10, 8), end: at(10, 9) });
const exam = ev({ title: "MAST30027 Exam", start: at(14, 9), subjectId: 103, subjectCode: "MAST30027" });
const due: DueSubject[] = [
  { subjectId: 101, code: "FNCE10002", due: 9 },
  { subjectId: 102, code: "MAST30001", due: 5 },
];

describe("classesLeftToday", () => {
  test("classes already over are not counted", () => {
    expect(classesLeftToday([pastClass, morningClass], NOW)).toEqual([morningClass]);
  });
});

describe("briefLine", () => {
  test("names the next exam within three weeks", () => {
    expect(briefLine([exam], NOW).exam).toBe("MAST30027 exam in 4 days");
    expect(briefLine([ev({ ...exam, start: at(32, 9), end: at(32, 11) })], NOW).exam).toBeNull();
  });

  test("an exam past its end is not next", () => {
    expect(nextExam([ev({ ...exam, start: at(9, 9), end: at(9, 11) })], NOW)).toBeNull();
  });
});

describe("suggestions", () => {
  test("next class, then exam, then the most-due subject not yet named", () => {
    const s = suggestions([morningClass, exam], due, NOW);
    expect(s.map((x) => [x.mode, x.subjectId])).toEqual([
      ["learn", 101],
      ["chat", 103],
      ["practice", 102],
    ]);
  });

  test("nothing on and nothing due suggests nothing", () => {
    expect(suggestions([], [], NOW)).toEqual([]);
  });
});

describe("rhythm helpers", () => {
  test("weekColumns ends at today, Monday first", () => {
    const weeks = weekColumns(NOW, 3);
    expect(weeks).toHaveLength(3);
    expect(weeks[0][0]?.date.getDay()).toBe(1);
    const last = weeks[2];
    expect(last[3]?.key).toBe("2026-12-10");
    expect(last.slice(4)).toEqual([null, null, null]);
  });

  test("heatLevel steps by minutes", () => {
    expect([0, 30, 29 * 60, 45 * 60, 90 * 60, 3 * 3600].map(heatLevel)).toEqual([0, 0, 1, 2, 3, 4]);
  });
});

describe("dueBySubject", () => {
  test("counts active due items per subject, most first", () => {
    const item = (subject_id: number | null, due: string, status: RevisionItem["status"] = "active") =>
      ({ subject_id, due, status }) as RevisionItem;
    const rows = dueBySubject(
      [item(1, "2026-12-09 00:00:00"), item(2, "2026-12-09 00:00:00"), item(2, "2026-12-08 00:00:00"),
       item(2, "2027-01-01 00:00:00"), item(1, "2026-12-01 00:00:00", "suspended")],
      NOW.getTime(),
    );
    expect(rows).toEqual([{ subjectId: 2, due: 2 }, { subjectId: 1, due: 1 }]);
  });
});
