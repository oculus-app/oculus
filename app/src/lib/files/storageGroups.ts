import { COURSES_DIR } from "@/lib/files/libraryLayout";
import { DB_PATH } from "@/lib/files/statePaths";
import { fileKindOf } from "@/lib/files/kinds";
import { displayCode } from "@/lib/format/format";

/** How Settings → Storage groups the files `storage_report` lists, each by
 *  its data-dir-relative path. */

/** The kinds Storage names; every other file is "Other". */
const STORAGE_TYPE: Partial<Record<string, string>> = { pdf: "PDFs", video: "Videos", picture: "Images", markdown: "Markdown" };

/** A file's type: the database with the files SQLite keeps beside it, else
 *  by its kind (`lib/files/kinds/`). */
export function storageType(path: string): string {
  if (path.startsWith(DB_PATH)) return "Database";
  const { id } = fileKindOf(path.split("/").pop() ?? path);
  return STORAGE_TYPE[id] ?? "Other";
}

/** Whose a file is: its subject's, by the subject's folder, or the app's for
 *  `.oculus/` and anything else outside a subject. A `lectures/<id>` folder
 *  at the top of the data dir is its lecture's subject's. */
export function storageOwner(
  path: string,
  subjectByDir: ReadonlyMap<string, string>,
  subjectByLecture: ReadonlyMap<string, string>,
): string {
  const [top, second] = path.split("/");
  if (top === COURSES_DIR && second) return subjectByDir.get(second) ?? displayCode(second);
  if (top === "lectures" && second) return subjectByLecture.get(second) ?? "Lectures";
  return "App data";
}
