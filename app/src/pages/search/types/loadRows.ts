import { searchLibraryFiles, type LibraryFileHit } from "@/lib/db";
import { fileTitle } from "@/lib/files/labels";
import { readSyncedText } from "@/lib/search/syncedText";
import { hasDueHeaders, type SearchType } from "@/lib/search/typeList";
import { parseTaskDoc, type TaskDoc } from "@/pages/subject/content/assignments/grouping";

/** More than any library holds of one category; the list is read whole and
 *  narrowed in memory, so typing and the pills never query again. */
const READ_LIMIT = 5000;

export interface FileRow {
  file: LibraryFileHit;
  title: string;
  /** The subject's raw code. */
  code: string;
  /** The Markdown header's due date, status and points; only for a type that has them. */
  doc: TaskDoc | null;
}

export interface FileRows {
  rows: FileRow[];
  /** Files whose Markdown could not be read; they are left out, and said so. */
  unreadable: number;
}

/** Every file of a type's category, this term first. Assignments and quizzes
 *  have their headers read (`parseTaskDoc`, as the subject's lists do). */
export async function loadFileRows(type: SearchType): Promise<FileRows> {
  const files = await searchLibraryFiles("", READ_LIMIT, { category: type.kind.category });
  if (!hasDueHeaders(type.id)) {
    return { rows: files.map((file) => ({ file, title: fileTitle(file), code: file.subject_code, doc: null })), unreadable: 0 };
  }
  const { read, unreadable } = await readSyncedText(files);
  return {
    rows: read.map(({ file, markdown }) => {
      const doc = parseTaskDoc(markdown, file);
      return { file, title: doc.title, code: file.subject_code, doc };
    }),
    unreadable,
  };
}
