import type { DayHours } from "./usage/hours";
import { addDays, dayKey } from "./usage/days";

// Home's heading: one sentence picked from what the student is doing now
// against what they usually do — the hour, their usual study hours, the
// session they're in, their streak, time away, an exam close by. Templates
// only, never a model call (docs/shell.md, "Home").

/** What the heading is picked from. */
export interface HeadlineInput {
  now: Date;
  /** What Oculus calls the student; none leaves the name out. */
  name: string | null;
  /** Active seconds per local hour, by day key (`loadUsageHours`). */
  hours: ReadonlyMap<string, DayHours>;
  /** The nearest exam within the brief's window, if any. */
  exam: { code: string; days: number } | null;
}

/** A day counts as studied from this much active time. */
const STUDIED_SECONDS = 5 * 60;
/** Active time across this hour and the last that reads as a long session. */
const DEEP_SECONDS = 50 * 60;
/** Days away before "welcome back". */
const AWAY_DAYS = 3;

type Part = "morning" | "afternoon" | "evening" | "night";

/** Each template takes the name already punctuated: `, Andre` or nothing. */
type Line = (n: string) => string;

const LATE: Line[] = [
  (n) => `It's a late-night session${n}.`,
  (n) => `Burning the midnight oil${n}?`,
  (n) => `Still up${n}? Let's make it count.`,
];
const FIRST: Line[] = [(n) => `Welcome to Oculus${n}.`];
const DEEP: Line[] = [
  (n) => `You're in the zone${n}.`,
  (n) => `Deep focus${n}. Keep it going.`,
  (n) => `Look at you go${n}.`,
];
const EARLY: Line[] = [
  (n) => `Early start${n}.`,
  (n) => `Up with the sun${n}?`,
];
const WEEKEND: Line[] = [
  (n) => `A weekend session${n}. Respect.`,
  (n) => `Weekend study${n}? Future you says thanks.`,
];
const DEFAULT: Record<Part, Line[]> = {
  morning: [(n) => `Good morning${n}.`, (n) => `Morning${n}. What are we learning today?`],
  afternoon: [(n) => `Good afternoon${n}.`, (n) => `Afternoon${n}. Ready when you are.`],
  evening: [(n) => `Good evening${n}.`, (n) => `Evening${n}. Let's get into it.`],
  night: [(n) => `A night session${n}.`, (n) => `Winding down or warming up${n}?`],
};

/** The time of day a session falls in; small hours are `night`. */
export function partOfDay(now: Date): Part {
  const h = now.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 21) return "evening";
  return "night";
}

/** The heading for `input`. */
export function headline({ now, name, hours, exam }: HeadlineInput): string {
  const n = name?.trim() ? `, ${name.trim()}` : "";
  const today = dayKey(now);
  const h = now.getHours();
  const part = partOfDay(now);
  // A pick is seeded by the day and the rule, so the heading holds still
  // while the same rule applies and changes when the day or the rule does.
  const pick = (rule: string, lines: Line[]) => lines[hash(`${today}:${rule}`) % lines.length](n);

  const past = [...hours].filter(([k]) => k < today);
  const studiedDays = past.filter(([, d]) => sum(d) >= STUDIED_SECONDS);
  const todayHours = hours.get(today) ?? [];
  const todayActive = sum(todayHours);

  if (studiedDays.length === 0 && todayActive < STUDIED_SECONDS * 6) return pick("first", FIRST);
  if (h < 5) return pick("late", LATE);

  const lastStudied = studiedDays.map(([k]) => k).sort().pop();
  const away = lastStudied ? daysBetween(lastStudied, now) : 0;
  if (away >= AWAY_DAYS && todayActive < STUDIED_SECONDS) {
    return pick("away", [
      (n) => `Welcome back${n}.`,
      (n) => `Good to see you again${n}.`,
      (n) => `${away} days away${n}. Let's ease back in.`,
    ]);
  }

  const recent = (todayHours[h] ?? 0) + (h > 0 ? (todayHours[h - 1] ?? 0) : 0);
  if (recent >= DEEP_SECONDS) return pick("deep", DEEP);

  if (exam && exam.days <= 2) {
    return pick("exam", [
      (n) => `Crunch time${n}.`,
      (n) => `Final stretch before ${exam.code}${n}.`,
    ]);
  }

  if (isUsualHour(studiedDays.map(([, d]) => d), h)) {
    return pick(`usual-${part}`, [
      (n) => `Right on time for your ${part} sprint${n}.`,
      (n) => `Ready for your ${part} sprint${n}?`,
      (n) => `Your usual ${part} session${n}. Let's go.`,
    ]);
  }

  const streak = streakBefore(hours, now);
  if (todayActive >= STUDIED_SECONDS && streak >= 2) {
    return pick("streak", [
      (n) => `${streak + 1} days in a row${n}. Keep it rolling.`,
      (n) => `Day ${streak + 1} of your streak${n}.`,
    ]);
  }
  if (todayActive < STUDIED_SECONDS && streak >= 3) {
    return pick("keep", [
      (n) => `Keep the streak alive${n}. Day ${streak + 1} starts now.`,
      (n) => `${streak} days running${n}. Make it ${streak + 1}.`,
    ]);
  }

  if (h < 8) return pick("early", EARLY);
  const weekday = now.getDay();
  if (weekday === 0 || weekday === 6) return pick("weekend", WEEKEND);
  return pick(part, DEFAULT[part]);
}

/** Whether hour `h` is one the student usually studies in: on at least three
 *  in ten of their studied days, and three days at least, they were active
 *  for ten minutes within an hour of it. */
export function isUsualHour(days: readonly DayHours[], h: number): boolean {
  if (days.length < 5) return false;
  const hits = days.filter((d) => (d[h - 1] ?? 0) + (d[h] ?? 0) + (d[h + 1] ?? 0) >= 600).length;
  return hits >= Math.max(3, Math.ceil(days.length * 0.3));
}

/** Studied days in a row ending yesterday. */
function streakBefore(hours: ReadonlyMap<string, DayHours>, now: Date): number {
  let n = 0;
  for (let d = addDays(now, -1); sum(hours.get(dayKey(d)) ?? []) >= STUDIED_SECONDS; d = addDays(d, -1)) n++;
  return n;
}

function daysBetween(key: string, now: Date): number {
  const [y, m, d] = key.split("-").map(Number);
  const then = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today.getTime() - then.getTime()) / 86_400_000);
}

function sum(xs: readonly number[]): number {
  return xs.reduce((s, x) => s + x, 0);
}

/** A small stable hash, for picking a variant. */
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
