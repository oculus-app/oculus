/**
 * Course content's source tick boxes as plain rules: four sources, all
 * ticked at first, and the last one ticked can never be unticked.
 */
import type { SourceId } from "./courseContent";

export const SOURCES: readonly { id: SourceId; label: string }[] = [
  { id: "slides", label: "Slides" },
  { id: "lectures", label: "Lectures" },
  { id: "discussion", label: "Ed Discussion" },
  { id: "lessons", label: "Ed Lessons" },
];

export const ALL_SOURCES: readonly SourceId[] = SOURCES.map((s) => s.id);

export const LAST_SOURCE_TIP = "At least one source must stay ticked";

/** Whether `id` can be unticked: another box stays ticked. A box that is not
 *  ticked can always be ticked. */
export function canUntick(ticked: readonly SourceId[], id: SourceId): boolean {
  return !ticked.includes(id) || ticked.length > 1;
}

/** `ticked` with `id` flipped, in the boxes' own order; the last ticked box stays. */
export function toggleSource(ticked: readonly SourceId[], id: SourceId): SourceId[] {
  if (!canUntick(ticked, id)) return [...ticked];
  const next = ticked.includes(id) ? ticked.filter((t) => t !== id) : [...ticked, id];
  return ALL_SOURCES.filter((s) => next.includes(s));
}

/** "4 results in 2 terms", with "1 source failed" when a ticked one did. */
export function resultsSummary(results: number, terms: number, failed: number): string {
  const text = `${results} ${results === 1 ? "result" : "results"} in ${terms} ${terms === 1 ? "term" : "terms"}`;
  return failed ? `${text}, ${failed} ${failed === 1 ? "source" : "sources"} failed` : text;
}
