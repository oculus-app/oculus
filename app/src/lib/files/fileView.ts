import { Channel, invoke } from "@tauri-apps/api/core";

/** What Rust derives to show a file (`file_view`): an Office file's PDF, a
 *  spreadsheet's text tables, that an unknown file reads as text, or
 *  nothing, in which case the table of kinds decides. */
export type FileFace =
  | { type: "pdf"; path: string }
  | { type: "markdown"; text: string }
  | { type: "text" }
  | { type: "none" };

export interface FileView {
  /** Bytes. */
  size: number;
  /** As Drive's `FileEntry.modified`. */
  modified: number | null;
  face: FileFace;
}

/**
 * Asks Rust what to draw for the data-dir file at `relativePath`, making a
 * derived face on demand (an Office file's PDF, which takes seconds; a
 * spreadsheet's text) and caching an agent's Office PDF out of its folder. `onConverting` runs once, only when a conversion actually runs.
 * Rejects with `outside-library`, `not-found`, `no-libreoffice`,
 * `office-conversion`, `sheet-unreadable` or a sentence. Subjects, the
 * student's folders and the agent workspace's outputs and attachments only:
 * a memory or a skill is read with `read_course_file` instead.
 */
export function fileView(relativePath: string, onConverting?: () => void): Promise<FileView> {
  const converting = new Channel<"converting">();
  if (onConverting) converting.onmessage = onConverting;
  return invoke<FileView>("file_view", { relativePath, converting });
}

/** The words for `file_view`'s refusal codes that are not a PDF's
 *  (`pdfNotice` has those); a sentence stays as it is. */
export function fileViewProblem(error: string): string {
  switch (error) {
    case "not-found": return "It isn't on disk any more.";
    case "outside-library": return "Oculus only opens files inside its library folder.";
    case "sheet-unreadable": return "Its sheets couldn't be read.";
    default: return error;
  }
}
