import { describe, expect, test } from "bun:test";
import { PERSONAL_COLOR } from "@/lib/ui/iconPreferences";
import {
  AUTO_PALETTE,
  assignAutoColors,
  courseColor,
  iconKey,
  resolveAutoColor,
  resolveSubjectColor,
  type SubjectColorEntry,
} from "@/lib/ui/subjectColors";
import { calTone, calendarColors, NO_SUBJECT, NO_SUBJECT_LABEL } from "@/lib/planning/calendar";

describe("subject colour resolver", () => {
  test("Personal / no subject resolves to neutral grey", () => {
    expect(resolveSubjectColor(null)).toBe(PERSONAL_COLOR);
    expect(resolveSubjectColor(undefined)).toBe(PERSONAL_COLOR);
    expect(resolveSubjectColor("")).toBe(PERSONAL_COLOR);
    expect(PERSONAL_COLOR).toBe("#8f98a0");

    const map = calendarColors([
      { subjectId: NO_SUBJECT, subjectCode: NO_SUBJECT_LABEL },
    ]);
    expect(map.get(NO_SUBJECT)).toBe(PERSONAL_COLOR);
  });

  test("a student's colour pick always wins over the automatic colour", () => {
    const subjects: SubjectColorEntry[] = [
      { id: 1, code: "COMP30027_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01" },
      { id: 2, code: "MULT20015_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01" },
    ];
    const auto = assignAutoColors(subjects);
    const prefs = { COMP30027: { color: "#12a594" } };

    expect(resolveSubjectColor("COMP30027_2026_SM2", prefs, auto)).toBe("#12a594");
    expect(resolveSubjectColor("COMP30027", prefs, auto)).toBe("#12a594");
    expect(resolveSubjectColor("MULT20015_2026_SM2", prefs, auto)).toBe(auto.MULT20015);
    expect(resolveAutoColor("COMP30027_2026_SM2", auto)).toBe(auto.COMP30027);
  });

  test("automatic colours are distinct for a term of up to seven subjects and fall back to hash beyond seven", () => {
    const seven: SubjectColorEntry[] = Array.from({ length: 7 }, (_, i) => ({
      id: i + 1,
      code: `SUBJ${10001 + i}_2026_SM2`,
      term_sort: "2026-07",
      created_at: "2026-07-01",
    }));
    const auto7 = assignAutoColors(seven);
    const colours = seven.map((s) => resolveSubjectColor(s.code, {}, auto7));
    expect(new Set(colours).size).toBe(7);
    expect(new Set(colours)).toEqual(new Set(AUTO_PALETTE));

    const eight: SubjectColorEntry[] = [
      ...seven,
      { id: 8, code: "SUBJ10008_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01" },
    ];
    const auto8 = assignAutoColors(eight);
    expect(resolveSubjectColor("SUBJ10008_2026_SM2", {}, auto8)).toBe(
      courseColor("SUBJ10008_2026_SM2"),
    );
  });

  test("automatic colours stay stable when a subject is added to the same term or another term", () => {
    const initial: SubjectColorEntry[] = [
      { id: 10, code: "COMP30027_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01 09:00:00" },
      { id: 20, code: "MAST20004_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01 09:00:00" },
      { id: 30, code: "PHYC20012_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01 09:00:00" },
    ];
    const before = assignAutoColors(initial);

    // Alphabetically earlier code with later created_at and smaller id.
    const addedSameTerm: SubjectColorEntry[] = [
      ...initial,
      { id: 5, code: "ACCT10001_2026_SM2", term_sort: "2026-07", created_at: "2026-07-10 12:00:00" },
    ];
    const afterSameTerm = assignAutoColors(addedSameTerm);
    for (const s of initial) {
      const key = iconKey(s.code);
      expect(afterSameTerm[key]).toBe(before[key]);
    }
    expect(new Set(Object.values(afterSameTerm)).size).toBe(4);

    // Subject added in a past term does not affect current-term colours.
    const addedOtherTerm: SubjectColorEntry[] = [
      ...addedSameTerm,
      { id: 1, code: "INFO10001_2025_SM1", term_sort: "2025-03", created_at: "2025-02-01 00:00:00" },
    ];
    const afterOtherTerm = assignAutoColors(addedOtherTerm);
    for (const s of addedSameTerm) {
      const key = iconKey(s.code);
      expect(afterOtherTerm[key]).toBe(afterSameTerm[key]);
    }
  });

  test("display code keying keeps one colour across terms and matches bare codes", () => {
    const subjects: SubjectColorEntry[] = [
      { id: 1, code: "COMP30027_2025_SM2", term_sort: "2025-07", created_at: "2025-07-01" },
      { id: 2, code: "COMP30027_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01" },
      { id: 3, code: "MULT20015_2026_SM2", term_sort: "2026-07", created_at: "2026-07-01" },
    ];
    const auto = assignAutoColors(subjects);
    expect(resolveSubjectColor("COMP30027_2025_SM2", {}, auto)).toBe(
      resolveSubjectColor("COMP30027_2026_SM2", {}, auto),
    );
    expect(resolveSubjectColor("COMP30027", {}, auto)).toBe(
      resolveSubjectColor("COMP30027_2026_SM2", {}, auto),
    );
    expect(courseColor("COMP30027_2026_SM2")).toBe(courseColor("COMP30027"));
  });

  test("calendarColors never recolours other subjects when one is hidden", () => {
    const subjects: SubjectColorEntry[] = [
      { id: 1, code: "COMP30027_2026_SM2", term_sort: "2026-07" },
      { id: 2, code: "MULT20015_2026_SM2", term_sort: "2026-07" },
      { id: 3, code: "PHYC20012_2026_SM2", term_sort: "2026-07" },
    ];
    const auto = assignAutoColors(subjects);
    const prefs = { COMP30027: { color: "#12a594" } };
    const events = [
      { subjectId: 1, subjectCode: "COMP30027" },
      { subjectId: 2, subjectCode: "MULT20015" },
      { subjectId: 3, subjectCode: "PHYC20012" },
      { subjectId: NO_SUBJECT, subjectCode: NO_SUBJECT_LABEL },
    ];

    const full = calendarColors(events, prefs, auto);
    const filtered = calendarColors(events.filter((e) => e.subjectId !== 1), prefs, auto);

    expect(full.get(1)).toBe("#12a594");
    expect(full.get(NO_SUBJECT)).toBe(PERSONAL_COLOR);
    expect(filtered.get(2)).toBe(full.get(2));
    expect(filtered.get(3)).toBe(full.get(3));
    expect(filtered.get(NO_SUBJECT)).toBe(PERSONAL_COLOR);
  });

  test("calTone wires the icon colour into --tone and flags past events with data-gone", () => {
    const live = calTone("#12a594", false);
    expect(live.className).toBe("cal-tone");
    expect((live.style as Record<string, string>)["--tone"]).toBe("#12a594");
    expect(live["data-gone"]).toBeUndefined();

    const gone = calTone(undefined, true);
    expect((gone.style as Record<string, string>)["--tone"]).toBe(PERSONAL_COLOR);
    expect(gone["data-gone"]).toBe("");
  });
});
