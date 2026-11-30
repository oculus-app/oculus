import type { Lecture } from "@/lib/db";
import type { Cue } from "./media/vtt";

/**
 * A lecture's two timelines (docs/sync.md): lecture time starts where the
 * capture starts, file time is a position in the downloaded file, and
 * `file time = lecture time + intro_secs`. Saved transcripts are in lecture
 * time; the player still runs on file time, so whatever pairs cues with the
 * video goes through here. The Rust twin is `echo360::timeline`.
 */

/** Seconds of intro before lecture time 0 in the lecture's file; a null
 *  `intro_secs` (not known yet) reads as 0. */
export function introSecs(lecture: Pick<Lecture, "intro_secs">): number {
  const secs = lecture.intro_secs;
  return secs != null && Number.isFinite(secs) && secs > 0 ? secs : 0;
}

/** Where lecture time `secs` is in the file. */
export function toFileTime(secs: number, intro: number): number {
  return secs + intro;
}

/** A transcript's cues moved onto the file's timeline. */
export function cuesInFileTime(cues: Cue[], intro: number): Cue[] {
  if (intro === 0) return cues;
  return cues.map((c) => ({
    ...c,
    start: toFileTime(c.start, intro),
    end: toFileTime(c.end, intro),
  }));
}
