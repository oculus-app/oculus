import { inIntro, toFileTime, toLectureTime } from "@/lib/lectures/timeline";

/**
 * A player's hidden lead: `lead` seconds at the start of the file that its
 * clock does not count (a lecture's copyright intro). Shown time is the
 * element's time less the lead, never below 0; a seek to shown `t` sets the
 * element to `t + lead`. A lead of 0 is the element's own clock.
 */

/** The clock for element time `t`. */
export function shownTime(t: number, lead: number): number {
  return lead > 0 ? toLectureTime(t, lead) : t;
}

/** The scrub bar's length for the element's `duration`. */
export function shownDuration(duration: number, lead: number): number {
  return lead > 0 ? toLectureTime(duration, lead) : duration;
}

/** The element time a seek to shown `t` lands on; before 0 is 0. */
export function elementTime(t: number, lead: number): number {
  return lead > 0 ? toFileTime(t, lead) : t;
}

/** Element time `t` is still in the lead. */
export function inLead(t: number, lead: number): boolean {
  return inIntro(t, lead);
}

/** How far through the lead element time `t` is, 0–1. */
export function leadProgress(t: number, lead: number): number {
  return lead > 0 ? Math.min(1, Math.max(0, t / lead)) : 1;
}

/**
 * Where ← or → takes the shown clock from `at`, or null for nothing. In the
 * lead → skips it to 0 and ← stays put; past it a step is 5 s, and ← stops
 * at 0, never going back into the lead.
 */
export function arrowSeek(key: "ArrowLeft" | "ArrowRight", at: number, leading: boolean): number | null {
  if (leading) return key === "ArrowRight" ? 0 : null;
  return key === "ArrowRight" ? at + 5 : Math.max(0, at - 5);
}
