import { fullCitation, parsedSourceOf } from "@/lib/citations/parse";
import { COURSES_DIR, isTopLevelPath, recordingOf } from "@/lib/files/libraryLayout";
import { ATTACHMENTS_DIR, OUTPUTS_DIR } from "@/lib/files/statePaths";

/** What a Thread info row opens: a library path the way a file chip opens
 *  it (`openCitation`), or an app route beside the chat. */
export type InfoTarget =
  | { kind: "library"; path: string; page?: number; at?: number }
  | { kind: "route"; href: string };

/** Where an agent's own instructions, skills and memories are read from;
 *  reading them is how every turn starts, not what the thread read. */
const READ_ROOTS = [COURSES_DIR, ATTACHMENTS_DIR, OUTPUTS_DIR];

/** What an agent makes for the student: its outputs and (from a thread
 *  rooted at the library) course files. Its memories are its own. */
const MADE_ROOTS = [COURSES_DIR, OUTPUTS_DIR];

/** Under one of `roots`, or the student's own at the data dir's top, which
 *  an agent reads and makes like a subject's files. */
const under = (path: string, roots: string[]) =>
  isTopLevelPath(path) || roots.some((root) => path.startsWith(`${root}/`));

/** The one key a file is known by: a parsed `.md` is the PDF or Office file
 *  it came from, and anything under a lecture's folder is the lecture. */
export function libraryKey(path: string): string {
  return recordingOf(path) ?? parsedSourceOf(path) ?? path;
}

export function isReadPath(path: string): boolean {
  return under(path, READ_ROOTS);
}

export function isMadePath(path: string): boolean {
  return under(path, MADE_ROOTS);
}

/** A tool's path as a library path, or null when it names nothing the
 *  library knows. */
export function toLibraryPath(raw: string | null | undefined): string | null {
  return fullCitation(raw?.trim())?.path ?? null;
}
