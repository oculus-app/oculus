import { describe, expect, test } from "bun:test";
import {
  CAL_VIEWS,
  DEFAULT_CAL_DISPLAY,
  NO_SUBJECT,
  VIEW_NAV,
  filterSubjects,
  isDefaultCalDisplay,
  layerShown,
  pastCodes,
  readCalDisplay,
  resetCalDisplay,
  subjectKey,
  subjectShown,
  writeCalDisplay,
  type CalEvent,
  type CalFilterSubject,
} from "@/lib/planning/calendar";

describe("the stored Display object", () => {
  test("nothing stored, malformed JSON or a non-object read as the defaults", () => {
    for (const raw of [null, "{", "[]", "42", "null"]) expect(readCalDisplay(raw)).toEqual(DEFAULT_CAL_DISPLAY);
  });

  test("round-trips through write", () => {
    const display = {
      view: "month" as const,
      hidden: ["lecture" as const, "note" as const],
      fullDay: true,
      filter: { subjects: ["COMP30027_2026_SM2", "personal"], not: true },
    };
    expect(readCalDisplay(writeCalDisplay(display))).toEqual(display);
  });

  test("an unknown field is dropped and a bad field costs only itself", () => {
    const read = readCalDisplay(
      JSON.stringify({ view: "fortnight", hidden: ["class", "class", "imported", 3], fullDay: "yes", weekStart: "sunday", filter: { subjects: ["MAST20004_2026_SM2", "", 7] } }),
    );
    expect(read).toEqual({
      view: "week",
      hidden: ["class"],
      fullDay: false,
      filter: { subjects: ["MAST20004_2026_SM2"], not: false },
    });
    expect("weekStart" in read).toBe(false);
  });

  test("a field missing from an older object starts at its default", () => {
    const read = readCalDisplay(JSON.stringify({ view: "agenda" }));
    expect(read).toEqual({ ...DEFAULT_CAL_DISPLAY, view: "agenda" });
  });

  test("Reset puts Display's choices back and keeps the subject filter", () => {
    const filter = { subjects: ["COMP30027_2026_SM2"], not: false };
    const changed = { view: "month" as const, hidden: ["due" as const], fullDay: true, filter };
    expect(isDefaultCalDisplay(changed)).toBe(false);
    const reset = resetCalDisplay(changed);
    expect(reset).toEqual({ ...DEFAULT_CAL_DISPLAY, filter });
    expect(isDefaultCalDisplay(reset)).toBe(true);
  });

  test("every view has its navigation", () => {
    for (const v of CAL_VIEWS) expect(VIEW_NAV[v.value]).toBeDefined();
  });
});

const subjects: CalFilterSubject[] = [
  { id: 1, code: "COMP30027_2026_SM2", name: "Machine Learning", is_current: true },
  { id: 2, code: "MAST20004_2026_SM2", name: "Probability", is_current: true },
  { id: 3, code: "COMP10001_2025_SM1", name: "Foundations of Computing", is_current: false },
];
const codeById = new Map(subjects.map((s) => [s.id, s.code]));

function event(subjectId: number, kind: CalEvent["kind"] = "class", subjectCode = "X"): CalEvent {
  return {
    id: `${subjectId}-${kind}`, kind, subjectId, subjectCode, title: "t", start: new Date(2026, 9, 14, 10), end: null,
    allDay: false, location: null, url: null, description: null, lectureId: null, localId: null, localSource: null,
    taskId: null, projectId: null, projectName: null,
  };
}

describe("which subjects show", () => {
  const past = pastCodes(subjects);
  const key = (id: number, code?: string) => subjectKey(event(id, "class", code), codeById);
  const none = { subjects: [], not: false };

  test("by default this term's subjects and Personal show, past terms' do not", () => {
    expect(subjectShown(key(1), none, past)).toBe(true);
    expect(subjectShown(key(2), none, past)).toBe(true);
    expect(subjectShown(key(NO_SUBJECT), none, past)).toBe(true);
    expect(subjectShown(key(3), none, past)).toBe(false);
  });

  test("a subject the table does not know keys by its bare code and shows by default", () => {
    expect(key(99, "ZZZZ10001")).toBe("ZZZZ10001");
    expect(subjectShown("ZZZZ10001", none, past)).toBe(true);
  });

  test("picking a past subject shows exactly what is picked", () => {
    const f = { subjects: ["COMP10001_2025_SM1"], not: false };
    expect(subjectShown(key(3), f, past)).toBe(true);
    expect(subjectShown(key(1), f, past)).toBe(false);
    expect(subjectShown(key(NO_SUBJECT), f, past)).toBe(false);
  });

  test("is none of takes the picked out of the default set", () => {
    const f = { subjects: ["COMP30027_2026_SM2"], not: true };
    expect(subjectShown(key(1), f, past)).toBe(false);
    expect(subjectShown(key(2), f, past)).toBe(true);
    expect(subjectShown(key(3), f, past)).toBe(false);
  });

  test("Filter lists subjects with events or picked, this term's apart from past terms'", () => {
    const listed = filterSubjects([event(2), event(3), event(NO_SUBJECT)], subjects, none);
    expect(listed.current.map((s) => s.id)).toEqual([2]);
    expect(listed.past.map((s) => s.id)).toEqual([3]);
    expect(listed.personal).toBe(true);
    const picked = filterSubjects([event(2)], subjects, { subjects: ["COMP30027_2026_SM2"], not: false });
    expect(picked.current.map((s) => s.id)).toEqual([1, 2]);
    expect(picked.personal).toBe(false);
  });
});

describe("layers", () => {
  test("a hidden layer hides only its own kind", () => {
    const d = { ...DEFAULT_CAL_DISPLAY, hidden: ["class" as const] };
    expect(layerShown(event(1, "class"), d)).toBe(false);
    expect(layerShown(event(1, "lecture"), d)).toBe(true);
  });
});
