import type { Chapter, Lecture } from "@/lib/db";

/**
 * A lecture's two timelines (docs/sync.md): lecture time starts where the
 * capture starts, file time is a position in the downloaded file, and
 * `file time = lecture time + intro_secs`. What a person or a chat agent
 * reads is lecture time; what drives the element or was measured on the file
 * (the saved position, chapter rows, the found end) is file time. Every
 * conversion goes through here; the Rust twin is `echo360::timeline`.
 */

/** Seconds of intro before lecture time 0 in the lecture's file; a null
 *  `intro_secs` (not known yet) reads as 0. */
export function introSecs(lecture: Pick<Lecture, "intro_secs">): number {
  const secs = lecture.intro_secs;
  return secs != null && Number.isFinite(secs) && secs > 0 ? secs : 0;
}

/** Where lecture time `secs` is in the file; before 0 is lecture 0. */
export function toFileTime(secs: number, intro: number): number {
  return Math.max(0, secs) + intro;
}

/** Lecture time at file time `secs`; the intro reads as lecture 0. */
export function toLectureTime(secs: number, intro: number): number {
  return Math.max(0, secs - intro);
}

/** File time `secs` is still in the intro. */
export function inIntro(secs: number, intro: number): boolean {
  return intro > 0 && secs < intro;
}

/** A lecture's stored chapters with their starts in lecture time; the first
 *  starts at lecture 0. */
export function chaptersInLectureTime<C extends Pick<Chapter, "start_seconds">>(
  chapters: C[],
  intro: number,
): C[] {
  if (intro === 0) return chapters;
  return chapters.map((c) => ({ ...c, start_seconds: toLectureTime(c.start_seconds, intro) }));
}

/**
 * Where the player opens a lecture, in file time: a requested lecture-time
 * second, else the saved position. With no saved position, or one still in
 * the intro, it opens at file 0, so the intro plays.
 */
export function openAt(
  lecture: Pick<Lecture, "intro_secs" | "progress_seconds">,
  requested?: number | null,
): number {
  const intro = introSecs(lecture);
  if (requested != null && Number.isFinite(requested)) return toFileTime(requested, intro);
  const saved = lecture.progress_seconds;
  return Number.isFinite(saved) && saved > 0 && !inIntro(saved, intro) ? saved : 0;
}

/** The saved position in lecture time; one in the intro is 0, not started. */
export function lecturePosition(lecture: Pick<Lecture, "intro_secs" | "progress_seconds">): number {
  return toLectureTime(lecture.progress_seconds, introSecs(lecture));
}

/** File time for the lecture-time SQL expression `secs`, for a statement
 *  over the `lectures` row aliased `alias`. */
export function fileTimeSql(secs: string, alias: string): string {
  return `(${secs} + COALESCE(MAX(${alias}.intro_secs, 0), 0))`;
}

/** `lecturePosition` in SQL, for a query over the `lectures` row aliased
 *  `alias`. */
export function lecturePositionSql(alias: string): string {
  return `MAX(0, ${alias}.progress_seconds - COALESCE(MAX(${alias}.intro_secs, 0), 0))`;
}
