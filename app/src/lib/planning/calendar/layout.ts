import { isInstant, type CalEvent, type CalKind } from "./model";
import { durationMinutes, minutesFromMidnight } from "./query";

/** Clear space kept between two drawn rectangles (px). */
export const GAP_PX = 1;

/** Shortest a timed block is drawn: one 15-minute slot at the grid's hour
 *  height, so a short class followed immediately by another never clashes. */
export const minBlockPx = (hourPx: number): number => hourPx / 4 - GAP_PX;

/** An instant chip's height and inset from the grid's top and bottom edges. */
export const CHIP_PX = 18;
export const CHIP_INSET = 2;

/** Vertical band from a block's top holding its title and time line. */
export const TEXT_PX = 34;

/** Tolerance for pixel-span comparisons against IEEE-754 rounding. */
const EPS = 1e-6;

export interface PlacedBlock {
  event: CalEvent;
  top: number;
  height: number;
  /** First lane, lanes it spans, and total lanes in its overlap cluster. */
  lane: number;
  span: number;
  of: number;
  /** A rail chip sits over this block's text band; reserve room on the right. */
  railOverText: boolean;
}

/** Instants at one minute, folded into one marker. */
export interface PlacedInstant {
  key: string;
  events: CalEvent[];
  minute: number;
  top: number;
  /** Overlaps a timed block, so drawn in the rail at the column's right edge. */
  rail: boolean;
}

export interface DayLayout {
  blocks: PlacedBlock[];
  instants: PlacedInstant[];
}

const LOUDNESS: Record<CalKind, number> = {
  due: 0,
  task: 1,
  note: 2,
  class: 3,
  lecture: 3,
  external: 4,
};

/** Orders folded items loudest first: Canvas deadlines, then tasks, then notes. */
export function byLoudness(a: CalEvent, b: CalEvent): number {
  return (
    LOUDNESS[a.kind] - LOUDNESS[b.kind] ||
    a.title.localeCompare(b.title) ||
    a.id.localeCompare(b.id)
  );
}

/** Whether a non-all-day instant falls inside the grid's displayed hours. */
export function isInstantOnGrid(
  event: CalEvent,
  fromHour: number,
  toHour: number,
): boolean {
  if (!isInstant(event) || event.allDay) return false;
  const m = minutesFromMidnight(event.start);
  return m >= fromHour * 60 && m <= toHour * 60;
}

/** Sorts a day's strip items so the loudest (and earliest on ties) leads the fold. */
export function foldStripDay(events: CalEvent[]): CalEvent[] {
  return [...events].sort(
    (a, b) =>
      LOUDNESS[a.kind] - LOUDNESS[b.kind] ||
      a.start.getTime() - b.start.getTime() ||
      a.title.localeCompare(b.title) ||
      a.id.localeCompare(b.id),
  );
}

/** One chip row in a month cell: a single event or same-minute instants folded together. */
export interface MonthChip {
  key: string;
  events: CalEvent[];
}

/**
 * Folds non-all-day instants sharing a clock minute into one chip ordered
 * loudest first (matching `layoutDay` in Week), while keeping spans, all-day
 * items and distinct-minute instants as individual chips in chronological order.
 */
export function foldMonthDay(events: CalEvent[]): MonthChip[] {
  const out: MonthChip[] = [];
  const folds = new Map<number, MonthChip>();

  for (const e of events) {
    if (!isInstant(e) || e.allDay) {
      out.push({ key: e.id, events: [e] });
      continue;
    }
    const minute = minutesFromMidnight(e.start);
    const existing = folds.get(minute);
    if (existing) {
      existing.events.push(e);
    } else {
      const chip: MonthChip = { key: `fold:${minute}`, events: [e] };
      folds.set(minute, chip);
      out.push(chip);
    }
  }

  for (const chip of folds.values()) {
    if (chip.events.length === 1) {
      chip.key = chip.events[0].id;
    } else {
      chip.events.sort(byLoudness);
    }
  }

  return out;
}

function overlaps(aTop: number, aH: number, bTop: number, bH: number): boolean {
  return aTop < bTop + bH - EPS && bTop < aTop + aH - EPS;
}

/**
 * Lays out one day column by drawn rectangles: timed blocks are packed using
 * their rendered height (minimum one 15-minute slot) and shortened at the foot;
 * instants at the same minute fold with the loudest first, close instants stack
 * without overlapping, and any instant landing on a block moves to the right rail.
 */
export function layoutDay(
  events: CalEvent[],
  fromHour: number,
  gridHeight: number,
  hourPx: number,
): DayLayout {
  const minPx = minBlockPx(hourPx);
  const y = (d: Date) => ((minutesFromMidnight(d) - fromHour * 60) / 60) * hourPx;

  const timed = events
    .filter(
      (e) =>
        !isInstant(e) &&
        !e.allDay &&
        minutesFromMidnight(e.start) >= fromHour * 60 &&
        y(e.start) < gridHeight - EPS,
    )
    .map((event) => {
      const exact = Math.max(0, y(event.start));
      // Shortened at the foot, never moved; only a block with less room than
      // one slot (such as a 23:59 zero-length row) is lifted by what it lacks.
      const wanted = Math.max(minPx, (durationMinutes(event) / 60) * hourPx - GAP_PX);
      const height = Math.max(minPx, Math.min(wanted, gridHeight - exact));
      const top = Math.max(0, Math.min(exact, gridHeight - height));
      return { event, top, height };
    })
    .sort(
      (a, b) =>
        a.top - b.top ||
        b.height - a.height ||
        a.event.id.localeCompare(b.event.id),
    );

  // Pack lanes over drawn rectangles, then widen each block into free lanes on its right.
  const blocks: PlacedBlock[] = [];
  let cluster: { event: CalEvent; top: number; height: number; lane: number }[] = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    if (cluster.length === 0) return;
    const laneEnds: number[] = [];
    for (const b of cluster) {
      let lane = laneEnds.findIndex((end) => end <= b.top + EPS);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = b.top + b.height + GAP_PX;
      b.lane = lane;
    }
    const of = laneEnds.length;
    for (const b of cluster) {
      let span = 1;
      while (
        b.lane + span < of &&
        !cluster.some(
          (o) =>
            o !== b &&
            o.lane === b.lane + span &&
            overlaps(o.top, o.height + GAP_PX, b.top, b.height + GAP_PX),
        )
      ) {
        span++;
      }
      blocks.push({ ...b, span, of, railOverText: false });
    }
    cluster = [];
    clusterEnd = -Infinity;
  };

  for (const b of timed) {
    if (b.top >= clusterEnd - EPS) flush();
    cluster.push({ ...b, lane: 0 });
    clusterEnd = Math.max(clusterEnd, b.top + b.height + GAP_PX);
  }
  flush();

  // Fold grid instants by clock minute.
  const folds = new Map<number, CalEvent[]>();
  for (const e of events) {
    if (!isInstant(e) || e.allDay) continue;
    const m = minutesFromMidnight(e.start);
    if (m < fromHour * 60 || ((m - fromHour * 60) / 60) * hourPx > gridHeight + EPS) {
      continue;
    }
    const list = folds.get(m);
    if (list) list.push(e);
    else folds.set(m, [e]);
  }

  const lo = CHIP_INSET;
  const hi = Math.max(lo, gridHeight - CHIP_PX - CHIP_INSET);
  const instants: PlacedInstant[] = [...folds.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minute, list]) => {
      const exact = ((minute - fromHour * 60) / 60) * hourPx;
      return {
        key: `${minute}`,
        events: [...list].sort(byLoudness),
        minute,
        top: Math.min(Math.max(exact - CHIP_PX / 2, lo), hi),
        rail: false,
      };
    });

  // Stack downwards so close chips never overlap, then push back inside the foot.
  for (let i = 1; i < instants.length; i++) {
    instants[i].top = Math.max(instants[i].top, instants[i - 1].top + CHIP_PX + GAP_PX);
  }
  for (let i = instants.length - 1; i >= 0; i--) {
    const limit = i === instants.length - 1 ? hi : instants[i + 1].top - CHIP_PX - GAP_PX;
    instants[i].top = Math.min(instants[i].top, limit);
  }

  for (const chip of instants) {
    for (const b of blocks) {
      if (!overlaps(chip.top, CHIP_PX, b.top, b.height)) continue;
      chip.rail = true;
      // Only a block reaching the column's right edge sits under the rail.
      if (
        b.lane + b.span === b.of &&
        overlaps(chip.top, CHIP_PX, b.top, Math.min(TEXT_PX, b.height))
      ) {
        b.railOverText = true;
      }
    }
  }

  return { blocks, instants };
}
