import { describe, expect, test } from "bun:test";
import {
  chaptersInLectureTime,
  inIntro,
  introSecs,
  lecturePosition,
  openAt,
  toFileTime,
  toLectureTime,
} from "@/lib/lectures/timeline";
import { parseVtt } from "@/lib/lectures/media";

const INTRO = 14.08;

describe("lecture time and file time", () => {
  test("a null, negative or missing intro reads as 0", () => {
    expect(introSecs({ intro_secs: null })).toBe(0);
    expect(introSecs({ intro_secs: -2 })).toBe(0);
    expect(introSecs({ intro_secs: NaN })).toBe(0);
    expect(introSecs({ intro_secs: INTRO })).toBe(INTRO);
  });

  test("the two directions, clamped at lecture 0", () => {
    expect(toFileTime(10, 4.07)).toBeCloseTo(14.07, 6);
    expect(toFileTime(0, INTRO)).toBe(INTRO);
    expect(toFileTime(-5, INTRO)).toBe(INTRO);
    expect(toLectureTime(734, INTRO)).toBeCloseTo(719.92, 6);
    expect(toLectureTime(5, INTRO)).toBe(0);
    expect(toLectureTime(toFileTime(600, INTRO), INTRO)).toBeCloseTo(600, 6);
    expect(toFileTime(600, 0)).toBe(600);
    expect(toLectureTime(600, 0)).toBe(600);
  });

  test("the intro is file time before it", () => {
    expect(inIntro(0, INTRO)).toBe(true);
    expect(inIntro(14, INTRO)).toBe(true);
    expect(inIntro(INTRO, INTRO)).toBe(false);
    expect(inIntro(0, 0)).toBe(false);
  });

  test("chapters show from lecture 0, and untouched with no intro", () => {
    const stored = [
      { start_seconds: 0, title: "Admin" },
      { start_seconds: 734, title: "Entropy" },
    ];
    const shown = chaptersInLectureTime(stored, INTRO);
    expect(shown.map((c) => c.start_seconds)).toEqual([0, 734 - INTRO]);
    expect(shown[1].title).toBe("Entropy");
    expect(chaptersInLectureTime(stored, 0)).toBe(stored);
  });

  test("the lecture-time marker is not a cue", () => {
    const vtt =
      "WEBVTT\n\nNOTE oculus: lecture time\n\n00:00:17.860 --> 00:00:20.570\n" +
      "<v Speaker 1>Testing, testing.\n\nNOTE CONF {\"raw\":[99,99]}\n";
    expect(parseVtt(vtt)).toEqual([{ start: 17.86, end: 20.57, text: "Testing, testing." }]);
  });
});

describe("where a lecture opens", () => {
  const at = (progress_seconds: number, intro_secs: number | null = INTRO) => ({
    progress_seconds,
    intro_secs,
  });

  test("unwatched opens on the intro", () => {
    expect(openAt(at(0))).toBe(0);
    expect(inIntro(openAt(at(0)), INTRO)).toBe(true);
  });

  test("a saved position still in the intro opens on it from the start", () => {
    expect(openAt(at(9))).toBe(0);
    expect(lecturePosition(at(9))).toBe(0);
  });

  test("a saved position past the intro resumes there, in the lecture", () => {
    expect(openAt(at(1435))).toBe(1435);
    expect(inIntro(openAt(at(1435)), INTRO)).toBe(false);
    expect(lecturePosition(at(1435))).toBeCloseTo(1420.92, 6);
  });

  test("a requested lecture second skips the intro; 0 is the lecture's start", () => {
    expect(openAt(at(1435), 0)).toBe(INTRO);
    expect(openAt(at(0), 60)).toBeCloseTo(74.08, 6);
  });

  test("no intro opens as it always has", () => {
    for (const intro of [0, null]) {
      expect(openAt(at(0, intro))).toBe(0);
      expect(inIntro(openAt(at(0, intro)), introSecs({ intro_secs: intro }))).toBe(false);
      expect(openAt(at(42, intro))).toBe(42);
      expect(openAt(at(42, intro), 0)).toBe(0);
    }
  });
});
