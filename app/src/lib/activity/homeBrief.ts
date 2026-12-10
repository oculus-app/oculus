import { sameDay, startOfDay } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import { isPast, type CalEvent } from "@/lib/planning/calendar";
import type { TutorMode } from "@/lib/harness/types";

// Home's sentences, written from the calendar and the review queue with no
// model call: opening Home must never cost anything (docs/shell.md, "Home").
// Everything here is pure; the page passes `now` and what it read.

/** One subject's due flashcards. */
export interface DueSubject {
  subjectId: number;
  code: string;
  due: number;
}

/** How far ahead Home names an exam. */
const EXAM_DAYS = 21;

/** A calendar title that names an exam. Calendars carry no exam kind, so the
 *  title is the only signal; "Exam review" counts, which is fine for a nudge. */
const EXAM_TITLE = /\bexam(?:ination)?s?\b/i;

/** A class still to come or under way today. */
export function classesLeftToday(events: readonly CalEvent[], now: Date): CalEvent[] {
  return events.filter((e) => e.kind === "class" && !e.allDay && sameDay(e.start, now) && !isPast(e, now));
}

/** The nearest exam within three weeks, or null. */
export function nextExam(events: readonly CalEvent[], now: Date): CalEvent | null {
  const limit = startOfDay(now).getTime() + (EXAM_DAYS + 1) * 86_400_000;
  return (
    events.find(
      (e) => EXAM_TITLE.test(e.title) && !isPast(e, now) && e.start.getTime() < limit,
    ) ?? null
  );
}

/** Whole calendar days from `now` to `d`: 0 today, 1 tomorrow. */
export function daysUntil(d: Date, now: Date): number {
  return Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86_400_000);
}

/** "10:00", "2:15 pm" — the locale's clock, without seconds. */
export function clock(d: Date): string {
  return d.toLocaleTimeString(displayLocale, { hour: "numeric", minute: "2-digit" });
}

export function salutation(now: Date): string {
  const h = now.getHours();
  if (h >= 5 && h < 12) return "Good morning";
  if (h >= 12 && h < 18) return "Good afternoon";
  return "Good evening";
}

/** The line under Home's heading: the date, and the next exam if one is near. */
export function briefLine(events: readonly CalEvent[], now: Date): { date: string; exam: string | null } {
  const date = now.toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "long" });
  const exam = nextExam(events, now);
  if (!exam) return { date, exam: null };
  const n = daysUntil(exam.start, now);
  const when = n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
  const who = exam.subjectId > 0 ? `${exam.subjectCode} exam` : exam.title;
  return { date, exam: `${who} ${when}` };
}

/** A prompt Home offers under its Ask box. Clicking one opens a new chat
 *  holding `prompt`, unsent, in `mode` and scoped to the subject. */
export interface Suggestion {
  label: string;
  prompt: string;
  mode: TutorMode;
  /** The subject the chat starts in; null leaves the choice to the student. */
  subjectId: number | null;
  code: string | null;
}

/** Up to three prompts from today: the next class, the nearest exam, the
 *  subject with the most cards due. Each subject is suggested once. */
export function suggestions(events: readonly CalEvent[], due: readonly DueSubject[], now: Date): Suggestion[] {
  const out: Suggestion[] = [];
  const used = new Set<number>();
  const subject = (id: number) => (id > 0 ? id : null);

  const next = classesLeftToday(events, now)[0];
  if (next) {
    out.push({
      label: `Prepare me for ${next.title}`,
      prompt: `Prepare me for today's class “${next.title}”: what should I know going in?`,
      mode: "learn",
      subjectId: subject(next.subjectId),
      code: next.subjectId > 0 ? next.subjectCode : null,
    });
    used.add(next.subjectId);
  }

  const exam = nextExam(events, now);
  if (exam && !used.has(exam.subjectId)) {
    const what = exam.subjectId > 0 ? `${exam.subjectCode} exam` : `“${exam.title}”`;
    const n = daysUntil(exam.start, now);
    out.push({
      label: `Plan my revision for the ${what}`,
      prompt: `Plan my revision for the ${what}. I have ${n <= 1 ? "a day" : `${n} days`} left.`,
      mode: "chat",
      subjectId: subject(exam.subjectId),
      code: exam.subjectId > 0 ? exam.subjectCode : null,
    });
    used.add(exam.subjectId);
  }

  for (const d of due) {
    if (out.length >= 3) break;
    if (used.has(d.subjectId)) continue;
    out.push({
      label: `Practise ${d.code}`,
      prompt: `Give me practice questions for ${d.code}, starting with what I find hardest.`,
      mode: "practice",
      subjectId: d.subjectId,
      code: d.code,
    });
    used.add(d.subjectId);
  }
  return out.slice(0, 3);
}
