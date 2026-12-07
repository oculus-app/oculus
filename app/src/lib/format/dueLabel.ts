import { displayLocale } from "./locale";
import { fmtTime, startOfDay } from "./format";

/** How urgent a due date is: past, within a week of today, or later. */
export type DueTone = "overdue" | "soon" | "later";

const DAY = 86_400_000;

/** Whole calendar days from `now`'s day to `d`'s (DST-safe: both are midnights). */
function dayOffset(d: Date, now: Date): number {
  return Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY);
}

/** Whether `d` is at the pickers' default due time, 23:59, which a label
 *  leaves out: the time says nothing the date doesn't. */
export const isEndOfDay = (d: Date) => d.getHours() === 23 && d.getMinutes() === 59;

/**
 * A due date as a list reads it: "Today", "Tomorrow", "Yesterday", a weekday
 * and date within a week ("Sun 6 Dec"), else the date ("13 Dec", with the year
 * when not this one). The clock time is added only when it is not the pickers'
 * default 23:59, and never with `time: false` (a cell too narrow for it).
 * Tone: overdue once past, soon from now to 7 days out.
 */
export function dueLabel(
  ms: number,
  now: Date = new Date(),
  { time = true }: { time?: boolean } = {},
): { text: string; tone: DueTone } {
  const d = new Date(ms);
  const days = dayOffset(d, now);
  let text: string;
  if (days === 0) text = "Today";
  else if (days === 1) text = "Tomorrow";
  else if (days === -1) text = "Yesterday";
  else if (Math.abs(days) < 7) {
    text = d.toLocaleDateString(displayLocale, { weekday: "short", day: "numeric", month: "short" });
  } else {
    const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
    if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
    text = d.toLocaleDateString(displayLocale, opts);
  }
  if (time && !isEndOfDay(d)) text += `, ${fmtTime(ms)}`;
  const tone: DueTone = ms < now.getTime() ? "overdue" : days <= 7 ? "soon" : "later";
  return { text, tone };
}
