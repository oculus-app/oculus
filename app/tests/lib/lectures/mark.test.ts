import { describe, expect, test } from "bun:test";
import { bandShape, markedCues, newMark, phraseRanges, routeMark } from "@/lib/lectures/mark";
import { lectureAtTarget } from "@/lib/lectures/openAt";

const cue = (start: number, end: number) => ({ start, end, text: "x" });
const cues = [cue(0, 10), cue(10, 20), cue(20, 30), cue(30, 40), cue(40, 50)];

describe("markedCues", () => {
  test("covers the lines overlapping from-to", () => {
    expect(markedCues(cues, { from: 15, to: 35 })).toEqual({ first: 1, last: 3 });
  });
  test("a cue ending exactly at from, or starting exactly at to, is outside", () => {
    expect(markedCues(cues, { from: 20, to: 30 })).toEqual({ first: 2, last: 2 });
  });
  test("a moment marks the cue it falls in", () => {
    expect(markedCues(cues, { from: 25, to: 25 })).toEqual({ first: 2, last: 2 });
  });
  test("nothing overlapping gives null", () => {
    expect(markedCues(cues, { from: 60, to: 70 })).toBeNull();
    expect(markedCues([], { from: 1, to: 2 })).toBeNull();
  });
});

describe("phraseRanges", () => {
  const found = (text: string, phrase: string) => phraseRanges(text, phrase).map(([a, b]) => text.slice(a, b));
  test("is case-insensitive and keeps the text's own case", () => {
    expect(found("The Integral Substitution rule", "integral substitution")).toEqual(["Integral Substitution"]);
  });
  test("is the exact phrase, not its words", () => {
    expect(found("an integral and a substitution", "integral substitution")).toEqual([]);
    expect(found("integral substitution, integral substitution", "integral substitution")).toHaveLength(2);
  });
  test("spacing and punctuation in either side match each other", () => {
    expect(found("so Fubini's theorem, then", "fubini s  theorem")).toEqual(["Fubini's theorem"]);
    expect(found("integral, substitution", "integral substitution")).toEqual(["integral, substitution"]);
    expect(found("integral   substitution", "integral-substitution")).toEqual(["integral   substitution"]);
  });
  test("regex characters in the phrase are literal", () => {
    expect(found("a (b) c", "(b)")).toEqual(["b"]);
    expect(found("cost is 3.5", "3.5")).toEqual(["3.5"]);
    expect(found("3x5", "3.5")).toEqual([]);
  });
  test("a phrase with no words marks nothing", () => {
    expect(phraseRanges("hello", "  ?! ")).toEqual([]);
  });
});

describe("marks", () => {
  test("newMark clamps a missing or backwards end to the moment and trims the phrase", () => {
    expect(newMark(10, undefined)).toMatchObject({ from: 10, to: 10, phrase: undefined });
    expect(newMark(10, 5)).toMatchObject({ to: 10 });
    expect(newMark(10, 20, "  fubini ")).toMatchObject({ to: 20, phrase: "fubini" });
    expect(newMark(1).seq).not.toBe(newMark(1).seq);
  });
  test("routeMark reads router state and rejects anything else", () => {
    const m = newMark(1319, 1569, "integral substitution");
    expect(routeMark({ mark: m })).toEqual(m);
    expect(routeMark(null)).toBeUndefined();
    expect(routeMark({ mark: { from: 5, to: 2, seq: 1 } })).toBeUndefined();
    expect(routeMark({ locate: { seq: 1 } })).toBeUndefined();
  });
  test("lectureAtTarget keeps &at= in the route and from/to/phrase in the state", () => {
    const { href, state } = lectureAtTarget({ id: "r1", subject_id: 3, title: "L" }, 1319, 1569, "fubini");
    expect(href).toContain("&at=1319");
    expect(href).not.toContain("1569");
    expect(state.mark).toMatchObject({ from: 1319, to: 1569, phrase: "fubini" });
  });
});

describe("bandShape", () => {
  // Real transcript shape: short neighbouring cues, one band across them.
  const real = [
    { start: 597.7, end: 598.159 },
    { start: 598.45, end: 601.289 },
    { start: 601.5, end: 604 },
    { start: 604.179, end: 605.619 },
    { start: 720.5, end: 723 },
  ].map((c) => ({ ...c, text: "x" }));
  const band = markedCues(real, { from: 600, to: 720 });
  const rows = real.map((_, i) => i);

  test("every cue between the first and last is banded, not only the first", () => {
    expect(band).toEqual({ first: 1, last: 3 });
    expect(rows.map((_, r) => bandShape(rows, r, band).marked)).toEqual([false, true, true, true, false]);
  });
  test("only the band's ends are rounded and only its first cue is labelled", () => {
    expect(bandShape(rows, 1, band)).toEqual({ marked: true, top: true, end: false, labelled: true });
    expect(bandShape(rows, 2, band)).toEqual({ marked: true, top: false, end: false, labelled: false });
    expect(bandShape(rows, 3, band)).toEqual({ marked: true, top: false, end: true, labelled: false });
  });
  test("a filtered list rounds where its rows jump over the band", () => {
    const filtered = [0, 1, 3, 4];
    expect(bandShape(filtered, 1, band).end).toBe(false);
    expect(bandShape(filtered, 2, band)).toMatchObject({ top: false, end: true });
    expect(bandShape(rows, 0, null).marked).toBe(false);
  });
});
