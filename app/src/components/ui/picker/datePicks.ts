import { displayLocale } from "@/lib/format/locale";
import { fmtTime } from "@/lib/format/format";
import type { PickerItem } from "./usePickerList";

/** A wall-clock time: what a picked day takes when none was typed. */
export type ClockTime = { h: number; m: number };

/** A deadline lands at the end of its day, a start at the beginning of the working one. */
export const DEFAULT_TIME: Record<"start" | "end", ClockTime> = {
  start: { h: 9, m: 0 },
  end: { h: 23, m: 59 },
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const day = (y: number, m: number, d: number) => new Date(y, m, d);
const addDays = (d: Date, n: number) => day(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = (now: Date) => day(now.getFullYear(), now.getMonth(), now.getDate());
/** Monday-first, as the calendar's weeks are. */
const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

/** The one weekday a word of two letters or more starts ("th", "fri", "weds"). */
function weekday(word: string): number | null {
  if (word === "weds") return 3;
  if (word.length < 2) return null;
  const hits = WEEKDAYS.flatMap((w, i) => (w.startsWith(word) ? [i] : []));
  return hits.length === 1 ? hits[0] : null;
}

/** The month a word of three letters or more starts ("dec", "sept", "december"). */
function month(word: string): number | null {
  if (word.length < 3) return null;
  const at = MONTHS.findIndex((m) => m.startsWith(word));
  return at < 0 ? null : at;
}

/** "5pm", "5:30 pm", "17:00", "noon", "midnight" (the end of the day, 23:59). */
function clock(text: string): ClockTime | null {
  if (text === "noon") return { h: 12, m: 0 };
  if (text === "midnight") return { h: 23, m: 59 };
  const ampm = /^(\d{1,2})(?::(\d{2}))?\s?(am|pm)$/.exec(text);
  if (ampm) {
    const h = Number(ampm[1]);
    const m = Number(ampm[2] ?? 0);
    if (h < 1 || h > 12 || m > 59) return null;
    return { h: (h % 12) + (ampm[3] === "pm" ? 12 : 0), m };
  }
  const h24 = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (h24) {
    const h = Number(h24[1]);
    const m = Number(h24[2]);
    return h > 23 || m > 59 ? null : { h, m };
  }
  return null;
}

const TIME = String.raw`(?:noon|midnight|\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}:\d{2})`;
const TIME_END = new RegExp(String.raw`^(.*?)(?:^|\s+)(?:at\s+)?(${TIME})$`);
const TIME_START = new RegExp(String.raw`^(?:at\s+)?(${TIME})\s+(.+)$`);

/** A day and month, made real: `null` when that day does not exist (31 Feb). */
function dayMonth(d: number, m: number, year: number | null, now: Date): Date | null {
  if (d < 1 || m < 0 || m > 11) return null;
  if (year != null) return d > daysIn(year, m) ? null : day(year, m, d);
  // The next time it comes round, today included; 29 Feb waits for a leap year.
  for (let y = now.getFullYear(); y < now.getFullYear() + 9; y++) {
    if (d > daysIn(y, m)) continue;
    const at = day(y, m, d);
    if (at >= today(now)) return at;
  }
  return null;
}

/** The date part, a local midnight, or null. */
function datePart(text: string, now: Date): Date | null {
  const base = today(now);
  if (text === "today" || text === "tod") return base;
  if (text === "tomorrow" || text === "tmr" || text === "tmrw" || text === "tom") return addDays(base, 1);
  if (/^(end of (the |this )?week|eow)$/.test(text)) return addDays(mondayOf(base), 6);
  if (/^(end of (the |this )?month|eom)$/.test(text)) return day(base.getFullYear(), base.getMonth() + 1, 0);
  if (text === "next week") return addDays(mondayOf(base), 7);

  const span = /^(?:in\s+)?(?:(\d{1,3})\s*|an?\s+)(days?|d|weeks?|wks?|w|months?|mos?)$/.exec(text);
  if (span) {
    const n = span[1] == null ? 1 : Number(span[1]);
    const unit = span[2][0];
    if (unit === "d") return addDays(base, n);
    if (unit === "w") return addDays(base, 7 * n);
    // A month on lands on the same day, or the last one the month has.
    const y = base.getFullYear();
    const m = base.getMonth() + n;
    return day(y, m, Math.min(base.getDate(), daysIn(y, m)));
  }

  const rel = /^(this|next)\s+(\w+)$/.exec(text);
  const wd = weekday(rel ? rel[2] : text);
  if (wd != null) {
    const ahead = (wd - base.getDay() + 7) % 7;
    if (!rel) return addDays(base, ahead || 7);
    if (rel[1] === "this") return addDays(base, ahead);
    const monday = addDays(mondayOf(base), 7);
    return addDays(monday, (wd + 6) % 7);
  }
  if (rel) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return dayMonth(Number(iso[3]), Number(iso[2]) - 1, Number(iso[1]), now);
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text);
  if (slash) {
    const y = slash[3] == null ? null : Number(slash[3]) + (slash[3].length === 2 ? 2000 : 0);
    return dayMonth(Number(slash[1]), Number(slash[2]) - 1, y, now);
  }

  // "12 dec", "12th december 2027", "dec 12", "dec 12th, 2027", and either after a weekday.
  const words = text.replace(/,/g, " ").split(/\s+/);
  if (words.length > 2 && weekday(words[0]) != null) words.shift();
  const year = words.length === 3 && /^\d{4}$/.test(words[2]) ? Number(words.pop()) : null;
  if (words.length !== 2) return null;
  const num = (w: string) => (/^\d{1,2}(st|nd|rd|th)?$/.test(w) ? parseInt(w, 10) : null);
  const [a, b] = words;
  const dm = num(a) != null ? [num(a), month(b)] : [num(b), month(a)];
  if (dm[0] == null || dm[1] == null) return null;
  return dayMonth(dm[0], dm[1], year, now);
}

/**
 * A typed date, English only, read against `now` in local time. Takes
 * "today", "tomorrow"/"tmr", a weekday ("fri", "friday", "this thu",
 * "next mon"), a day and month either way round with an optional year
 * ("12 dec", "dec 12", "12th december 2027", "12/12" day first, "2026-12-12"),
 * "in 3 days" / "2 weeks" / "in 1 month", "next week", "end of week",
 * "end of month", each with an optional time before or after ("5pm",
 * "5:30 pm", "at 17:00", "noon", "midnight"). Without a time the day takes
 * `time`. Garbage is `null`. The ambiguous cases, decided:
 * - a bare weekday is the next one strictly after today; "this fri" counts
 *   today; "next fri" is the Friday of next (Monday-first) week;
 * - a bare time is today, or tomorrow once that time has passed;
 * - a day and month with no year is the next one, today included; numbers
 *   are day first ("3/4" is 3 April) whatever the locale;
 * - "midnight" is the end of the day named (23:59), as a deadline means it;
 * - "in 1 month" from 31 Jan is the last of February;
 * - "next week" is next Monday; "end of week" is this Sunday;
 * - a time the clocks skip (2:30 am as DST starts) is an hour later.
 */
export function parseDate(text: string, now: Date, time: ClockTime): Date | null {
  const q = text.trim().toLowerCase().replace(/\s+/g, " ").replace(/^(on|by|due) /, "");
  if (!q) return null;
  const end = TIME_END.exec(q);
  const start = end ? null : TIME_START.exec(q);
  const [rest, typed] = end ? [end[1], end[2]] : start ? [start[2], start[1]] : [q, null];
  const at = typed == null ? null : clock(typed);
  if (typed != null && !at) return null;
  let date: Date | null;
  if (at && !rest) {
    const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), at.h, at.m);
    date = tonight > now ? today(now) : addDays(today(now), 1);
  } else date = datePart(rest, now);
  if (!date) return null;
  const { h, m } = at ?? time;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
}

/** "Fri 4 Dec", the quick picks' hint. */
export const weekdayDate = (d: Date) =>
  d.toLocaleDateString(displayLocale, { weekday: "short", day: "numeric", month: "short" });

/** "11 Dec, 11:59 pm", with the year when it is not `now`'s; `dateOnly` drops the time. */
export function dateTimeLabel(d: Date, now: Date = new Date(), dateOnly = false): string {
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  const date = d.toLocaleDateString(displayLocale, opts);
  return dateOnly ? date : `${date}, ${fmtTime(d.getTime())}`;
}

export type DateKind = "due" | "start";

/** A row's id for a date: its instant. */
export const dateId = (d: Date) => `date:${d.getTime()}`;
/** The instant in a {@link dateId}, else null. */
export const dateOfId = (id: string) => (id.startsWith("date:") ? new Date(Number(id.slice(5))) : null);
export const PICK_DATE = "pick";
export const REMOVE_DATE = "remove";

/**
 * Why a date can't be picked: a due date must come after the start, and a
 * start before the due date (a timeline draws anything else as bad data).
 * `other` is the other date's instant.
 */
export function dateConflict(kind: DateKind, d: Date, other: number | null | undefined): string | undefined {
  if (other == null) return undefined;
  if (kind === "due" && d.getTime() <= other) return "On or before the start";
  if (kind === "start" && d.getTime() >= other) return "On or after the due date";
  return undefined;
}

/** The typed row: the day's name and its date and time, or why it can't be picked. */
export function parsedPick(text: string, kind: DateKind, now: Date, other?: number | null): PickerItem[] {
  if (!text.trim()) return [];
  const d = parseDate(text, now, DEFAULT_TIME[kind === "due" ? "end" : "start"]);
  if (!d) return [{ id: "unread", label: `“${text.trim()}”`, disabled: "Not a date this reads" }];
  const offset = Math.round((today(d).getTime() - today(now).getTime()) / 86_400_000);
  const label = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : d.toLocaleDateString(displayLocale, { weekday: "long" });
  return [{ id: dateId(d), label, hint: dateTimeLabel(d, now), disabled: dateConflict(kind, d, other) }];
}

/**
 * Today, Tomorrow, End of this week (Sunday), Next week (Monday), each at the
 * kind's default time with its date as the hint; then Pick a date… and,
 * when there is a value, Remove.
 */
export function quickPicks(kind: DateKind, now: Date, opts: { hasValue: boolean; other?: number | null }): PickerItem[] {
  const { h, m } = DEFAULT_TIME[kind === "due" ? "end" : "start"];
  const base = today(now);
  const at = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
  const picks: [string, Date][] = [
    ["Today", base],
    ["Tomorrow", addDays(base, 1)],
    ["End of this week", addDays(mondayOf(base), 6)],
    ["Next week", addDays(mondayOf(base), 7)],
  ];
  const items: PickerItem[] = picks.map(([label, d]) => ({
    id: dateId(at(d)),
    label,
    hint: weekdayDate(d),
    section: "Quick picks",
    disabled: dateConflict(kind, at(d), opts.other),
  }));
  items.push({ id: PICK_DATE, label: "Pick a date…", section: "Quick picks" });
  if (opts.hasValue) {
    items.push({ id: REMOVE_DATE, label: kind === "due" ? "Remove due date" : "Remove start date", tone: "danger", section: "Quick picks" });
  }
  return items;
}
