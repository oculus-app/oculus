/** The sync engine's phase keys in the words a subject's tabs use. `ed` is
 *  announced before the Ed course resolves and then counts the board's threads. */
export const SYNC_PHASE: Record<string, string> = {
  home: "Overview",
  announcements: "Announcements",
  assignments: "Assignments",
  modules: "Modules",
  files: "Files",
  ed: "Discussion",
  ed_lessons: "Lessons",
  lectures: "Lectures",
};

/** A phase's word, or null for `complete` and anything unnamed: a raw key
 *  never reaches the screen. */
export function syncPhaseWord(phase: string | null | undefined): string | null {
  return phase ? (SYNC_PHASE[phase] ?? null) : null;
}
