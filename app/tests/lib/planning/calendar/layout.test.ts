import { describe, expect, test } from "bun:test";
import {
  CHIP_INSET,
  CHIP_PX,
  GAP_PX,
  TEXT_PX,
  byLoudness,
  foldStripDay,
  isInstantOnGrid,
  layoutDay,
  minBlockPx,
  type CalEvent,
  type CalKind,
} from "@/lib/planning/calendar";

const at = (hour: number, minute = 0, dayOffset = 0) =>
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

const HOUR_PX = 46;

describe("calendar day-column layout", () => {
  test("back-to-back classes stay full width without clashing", () => {
    const a = makeEvent("A", "class", at(9, 0), at(10, 0));
    const b = makeEvent("B", "class", at(10, 0), at(11, 0));
    const c = makeEvent("C", "class", at(10, 10), at(10, 25));
    const d = makeEvent("D", "class", at(10, 25), at(11, 0));

    const regular = layoutDay([a, b], 8, 10 * HOUR_PX, HOUR_PX);
    expect(regular.blocks).toHaveLength(2);
    for (const placed of regular.blocks) {
      expect(placed.lane).toBe(0);
      expect(placed.span).toBe(1);
      expect(placed.of).toBe(1);
    }
    expect(regular.blocks[0].top + regular.blocks[0].height + GAP_PX).toBeCloseTo(
      regular.blocks[1].top,
      6,
    );

    // Non-quarter-hour boundaries that trigger IEEE-754 rounding still touch cleanly.
    const fractional = layoutDay([c, d], 8, 10 * HOUR_PX, HOUR_PX);
    expect(fractional.blocks.map((x) => [x.lane, x.of])).toEqual([
      [0, 1],
      [0, 1],
    ]);
  });

  test("a 15-minute class before another does not clash at any hour height", () => {
    const short = makeEvent("Project 2 check-in", "class", at(10, 45), at(11, 0));
    const next = makeEvent("PHYC20012 Lecture", "class", at(11, 0), at(12, 0));

    for (const hourPx of [46, 54.25, 68]) {
      const { blocks } = layoutDay([short, next], 7, 12 * hourPx, hourPx);
      expect(blocks).toHaveLength(2);
      expect(blocks[0].height).toBeCloseTo(minBlockPx(hourPx), 6);
      expect(blocks[0].of).toBe(1);
      expect(blocks[1].of).toBe(1);
      expect(blocks[0].top + blocks[0].height).toBeLessThan(blocks[1].top);
    }
  });

  test("packing uses the drawn rectangle, so a sub-15m class clashes with one 10m later", () => {
    const tiny = makeEvent("Brief sync", "class", at(10, 0), at(10, 5));
    const after = makeEvent("Next class", "class", at(10, 10), at(11, 0));

    const { blocks } = layoutDay([tiny, after], 8, 10 * HOUR_PX, HOUR_PX);
    expect(blocks[0].height).toBeCloseTo(minBlockPx(HOUR_PX), 6);
    expect(blocks[0].of).toBe(2);
    expect(blocks[1].of).toBe(2);
    expect(blocks[0].lane).not.toBe(blocks[1].lane);
  });

  test("a true clash shares lanes and a free lane to the right widens its neighbour", () => {
    const longA = makeEvent("Long A", "class", at(9, 0), at(12, 0));
    const shortB = makeEvent("Short B", "class", at(9, 0), at(10, 0));
    const midC = makeEvent("Mid C", "class", at(10, 0), at(12, 0));
    const clashD = makeEvent("Clash D", "class", at(10, 30), at(11, 30));

    const { blocks } = layoutDay([longA, shortB, midC, clashD], 8, 10 * HOUR_PX, HOUR_PX);
    const byId = new Map(blocks.map((b) => [b.event.id, b]));
    expect(byId.get("Long A")).toMatchObject({ lane: 0, span: 1, of: 3 });
    expect(byId.get("Short B")).toMatchObject({ lane: 1, span: 2, of: 3 });
    expect(byId.get("Mid C")).toMatchObject({ lane: 1, span: 1, of: 3 });
    expect(byId.get("Clash D")).toMatchObject({ lane: 2, span: 1, of: 3 });
  });

  test("a block past the grid's foot is shortened, never moved", () => {
    const gridHeight = 10 * HOUR_PX; // 8:00–18:00
    const late = makeEvent("Evening lab", "class", at(17, 30), at(19, 0));

    const { blocks } = layoutDay([late], 8, gridHeight, HOUR_PX);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].top).toBeCloseTo(9.5 * HOUR_PX, 6);
    expect(blocks[0].height).toBeCloseTo(0.5 * HOUR_PX, 6);
    expect(blocks[0].top + blocks[0].height).toBeCloseTo(gridHeight, 6);
  });

  test("a zero-length 23:59 class stays inside the 24h grid at minimum height", () => {
    const gridHeight = 24 * HOUR_PX;
    const midnight = makeEvent("Midnight marker class", "class", at(23, 59), at(23, 59));

    const { blocks } = layoutDay([midnight], 0, gridHeight, HOUR_PX);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].height).toBeCloseTo(minBlockPx(HOUR_PX), 6);
    expect(blocks[0].top).toBeCloseTo(gridHeight - minBlockPx(HOUR_PX), 6);
    expect(blocks[0].top + blocks[0].height).toBeCloseTo(gridHeight, 6);
  });

  test("five instants at 23:59 fold into one marker with loudest first", () => {
    const events = [
      makeEvent("Write report", "task", at(23, 59)),
      makeEvent("Note to submit", "note", at(23, 59)),
      makeEvent("Q3 iterations", "task", at(23, 59)),
      makeEvent("Project 2: report", "due", at(23, 59)),
      makeEvent("Questions 5-8", "task", at(23, 59)),
    ];

    const { instants } = layoutDay(events, 0, 24 * HOUR_PX, HOUR_PX);
    expect(instants).toHaveLength(1);
    expect(instants[0].rail).toBe(false);
    expect(instants[0].events.map((e) => e.id)).toEqual([
      "Project 2: report",
      "Q3 iterations",
      "Questions 5-8",
      "Write report",
      "Note to submit",
    ]);
    expect(instants[0].top + CHIP_PX).toBeLessThanOrEqual(24 * HOUR_PX - CHIP_INSET);
  });

  test("an instant inside a block moves to the rail and reserves text only when they meet", () => {
    const lecture = makeEvent("COMP30027 Lecture", "class", at(12, 0), at(14, 0));
    const atTop = makeEvent("Task at noon", "task", at(12, 0));
    const atFree = makeEvent("Free note", "note", at(15, 0));

    const topHit = layoutDay([lecture, atTop, atFree], 8, 10 * HOUR_PX, HOUR_PX);
    expect(topHit.blocks[0].railOverText).toBe(true);
    expect(topHit.instants[0].rail).toBe(true);
    expect(topHit.instants[1].rail).toBe(false);

    // An instant low inside a tall block goes to the rail, but clears the text band.
    const low = makeEvent("Low deadline", "due", at(13, 30));
    const lowHit = layoutDay([lecture, low], 8, 10 * HOUR_PX, HOUR_PX);
    expect(lowHit.instants[0].rail).toBe(true);
    expect(lowHit.instants[0].top).toBeGreaterThan(lowHit.blocks[0].top + TEXT_PX);
    expect(lowHit.blocks[0].railOverText).toBe(false);
  });

  test("only the rightmost clashing lane reserves space for a rail chip", () => {
    const left = makeEvent("Left class", "class", at(14, 15), at(15, 15));
    const right = makeEvent("Right class", "class", at(14, 15), at(15, 15));
    const note = makeEvent("Clash note", "note", at(14, 15));

    const { blocks, instants } = layoutDay([left, right, note], 8, 10 * HOUR_PX, HOUR_PX);
    const lane0 = blocks.find((b) => b.lane === 0)!;
    const lane1 = blocks.find((b) => b.lane === 1)!;
    expect(instants[0].rail).toBe(true);
    expect(lane0.railOverText).toBe(false);
    expect(lane1.railOverText).toBe(true);
  });

  test("two instants ten minutes apart stack down the rail without overlapping", () => {
    const lab = makeEvent("PHYC20012 Lab", "class", at(14, 0), at(16, 0));
    const ps8 = makeEvent("Problem Set 8", "due", at(14, 0));
    const quiz9 = makeEvent("Quiz 9", "due", at(14, 10));

    const { blocks, instants } = layoutDay([lab, quiz9, ps8], 7, 12 * HOUR_PX, HOUR_PX);
    expect(instants).toHaveLength(2);
    expect(instants[0].events[0].id).toBe("Problem Set 8");
    expect(instants[1].events[0].id).toBe("Quiz 9");
    expect(instants[0].rail).toBe(true);
    expect(instants[1].rail).toBe(true);
    expect(instants[1].top).toBeGreaterThanOrEqual(instants[0].top + CHIP_PX + GAP_PX);
    expect(blocks[0].railOverText).toBe(true);
  });

  test("close instants near the bottom edge stack cleanly inside the grid", () => {
    const gridHeight = 24 * HOUR_PX;
    const early = makeEvent("First late", "due", at(23, 50));
    const late = makeEvent("Second late", "task", at(23, 59));

    const { instants } = layoutDay([late, early], 0, gridHeight, HOUR_PX);
    expect(instants).toHaveLength(2);
    expect(instants[1].top + CHIP_PX).toBeLessThanOrEqual(gridHeight - CHIP_INSET);
    expect(instants[0].top + CHIP_PX + GAP_PX).toBeLessThanOrEqual(instants[1].top);
  });

  test("strip folding and on-grid split agree across hours", () => {
    const allDay = makeEvent("All day", "note", at(0, 0), null, { allDay: true });
    const inside = makeEvent("Noon due", "due", at(12, 0));
    const outside = makeEvent("Late due", "due", at(23, 59));
    const earlyTask = makeEvent("Late task", "task", at(22, 0));

    expect(isInstantOnGrid(allDay, 7, 19)).toBe(false);
    expect(isInstantOnGrid(inside, 7, 19)).toBe(true);
    expect(isInstantOnGrid(outside, 7, 19)).toBe(false);
    expect(isInstantOnGrid(outside, 0, 24)).toBe(true);

    expect(foldStripDay([allDay, earlyTask, outside]).map((e) => e.id)).toEqual([
      "Late due",
      "Late task",
      "All day",
    ]);
    expect(byLoudness(outside, earlyTask)).toBeLessThan(0);
  });
});
