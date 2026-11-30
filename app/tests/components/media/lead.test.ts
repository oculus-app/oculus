import { describe, expect, test } from "bun:test";
import {
  arrowSeek,
  elementTime,
  inLead,
  leadProgress,
  shownDuration,
  shownTime,
} from "@/components/media/player/lead";

const LEAD = 14.08;

describe("a player's hidden lead", () => {
  test("the clock and the scrub bar count from the end of the lead", () => {
    expect(shownTime(0, LEAD)).toBe(0);
    expect(shownTime(7, LEAD)).toBe(0);
    expect(shownTime(74.08, LEAD)).toBeCloseTo(60, 6);
    expect(shownDuration(3078.18, LEAD)).toBeCloseTo(3064.1, 6);
  });

  test("a seek to shown t lands at t + lead, never back in the lead", () => {
    expect(elementTime(0, LEAD)).toBe(LEAD);
    expect(elementTime(60, LEAD)).toBeCloseTo(74.08, 6);
    expect(elementTime(-5, LEAD)).toBe(LEAD);
  });

  test("the lead plays until its end, and its progress fills to 1", () => {
    expect(inLead(0, LEAD)).toBe(true);
    expect(inLead(LEAD, LEAD)).toBe(false);
    expect(leadProgress(7.04, LEAD)).toBeCloseTo(0.5, 6);
    expect(leadProgress(20, LEAD)).toBe(1);
  });

  test("→ skips the lead to 0 and ← waits in it; past it a step is 5 s down to 0", () => {
    expect(arrowSeek("ArrowRight", 0, true)).toBe(0);
    expect(arrowSeek("ArrowLeft", 0, true)).toBeNull();
    expect(arrowSeek("ArrowRight", 30, false)).toBe(35);
    expect(arrowSeek("ArrowLeft", 3, false)).toBe(0);
  });

  test("a lead of 0 is the element's own clock", () => {
    for (const t of [0, 3.5, 3600]) {
      expect(shownTime(t, 0)).toBe(t);
      expect(elementTime(t, 0)).toBe(t);
      expect(shownDuration(t, 0)).toBe(t);
      expect(inLead(t, 0)).toBe(false);
    }
  });
});
