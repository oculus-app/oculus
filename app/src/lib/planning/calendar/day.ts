import { sameDay, startOfDay } from "@/lib/format/format";
import { addDays } from "./dates";
import { byLoudness } from "./layout";
import { isInstant, type CalEvent } from "./model";

/** Deadlines and tasks listed after the day. */
export const AFTER_COUNT = 4;

/** What the Day view's side column lists for one day. */
export interface DayLists {
  /** Timed classes and recordings; an all-day class is a notice in the strip. */
  classes: CalEvent[];
  /** Events from imported calendars, all day first, then by time. */
  external: CalEvent[];
  /** Deadlines and tasks on the day: all-day first, then by time, loudest first on a tie. */
  due: CalEvent[];
  notes: CalEvent[];
  /** The day's next timed class to start after `now`; only when the day is today. */
  upNext: CalEvent | null;
  /** The first {@link AFTER_COUNT} deadlines and tasks from the next midnight on. */
  after: CalEvent[];
}

const isDue = (e: CalEvent) => e.kind === "due" || e.kind === "task";

/** All-day rows lead, then by start, loudest first at one minute. */
function byTime(a: CalEvent, b: CalEvent): number {
  return Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime() || byLoudness(a, b);
}

/**
 * Sorts `events` (the calendar as filtered on screen) into the side column's
 * lists for `day`. An event belongs to the day it starts on, as on the grid,
 * so a class running past midnight is the earlier day's and never "next" on
 * the later one.
 */
export function dayLists(day: Date, events: CalEvent[], now: Date): DayLists {
  const from = startOfDay(day).getTime();
  const to = addDays(startOfDay(day), 1).getTime();
  const all = events.filter((e) => e.start.getTime() >= from && e.start.getTime() < to);
  const classes = all.filter((e) => !isInstant(e) && !e.allDay && e.kind !== "external").sort(byTime);
  const upNext = sameDay(day, now)
    ? (classes.find((e) => e.start.getTime() > now.getTime()) ?? null)
    : null;
  return {
    classes,
    external: all.filter((e) => e.kind === "external").sort(byTime),
    due: all.filter(isDue).sort(byTime),
    notes: all.filter((e) => e.kind === "note").sort(byTime),
    upNext,
    after: events
      .filter((e) => isDue(e) && e.start.getTime() >= to)
      .sort((a, b) => a.start.getTime() - b.start.getTime() || byLoudness(a, b))
      .slice(0, AFTER_COUNT),
  };
}

/** "1 h 10 min", "45 min", "2 h": the wait until `at`, never negative. */
export function fmtUntil(at: Date, now: Date): string {
  const mins = Math.max(0, Math.ceil((at.getTime() - now.getTime()) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
