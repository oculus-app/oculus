import { describe, expect, test } from "bun:test";
import { isStarted, progressLabel, upNextFrom, watchedFraction } from "@/lib/lectures/end";
import { lecture as fixture } from "../weeks/fixtures";
import type { Lecture } from "@/lib/db";

const INTRO = 14.08;
const lecture = (extra: Partial<Lecture>): Lecture => ({
  ...fixture("2026-08-04"),
  duration_seconds: 3000,
  intro_secs: INTRO,
  ...extra,
});

describe("a lecture's progress, shown in lecture time", () => {
  test("a position in the intro is not started", () => {
    expect(isStarted(lecture({ progress_seconds: 12 }))).toBe(false);
    expect(progressLabel(lecture({ progress_seconds: 12 })).text).toBe("Not watched");
    expect(watchedFraction(lecture({ progress_seconds: 12 }))).toBe(0);
    expect(isStarted(lecture({ progress_seconds: 12, intro_secs: 0 }))).toBe(true);
  });

  test("time left and the fraction count the lecture, not the file", () => {
    const halfway = lecture({ progress_seconds: 1500 + INTRO });
    expect(progressLabel(halfway).text).toBe("25:00 left");
    expect(watchedFraction(halfway)).toBeCloseTo(0.5, 6);
  });

  test("Up Next's second is lecture time, from the found end or before the file's", () => {
    expect(upNextFrom(lecture({}), 3000)).toBeCloseTo(2980, 6);
    const found = lecture({ content_end_status: "ready", content_end_seconds: 2900 });
    expect(upNextFrom(found, 3000)).toBeCloseTo(2900 - INTRO, 6);
    expect(upNextFrom(lecture({ intro_secs: null }), 3000)).toBe(2980);
  });
});
