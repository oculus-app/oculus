import { getFilesForSubject, type DbFile } from "@/lib/db";
import { readCourseFile } from "@/lib/files/courseFiles";
import type { CalEvent } from "./model";

const CANVAS_LINK = /^\[Open in Canvas\]\((https?:\/\/[^\s)]+)\)\s*$/m;
const TITLE = /^# (.+)$/m;

const sameTitle = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/** Whether `event` is a Canvas deadline, the kind a synced page can back. */
export function isCanvasDeadline(event: CalEvent): boolean {
  return event.kind === "due" && event.localId == null && event.subjectId > 0;
}

/**
 * The synced assignment or quiz page behind a Canvas deadline: the document
 * whose Open in Canvas link is the event's URL, else the one with its title
 * (a quiz's calendar entry links to its assignment shell, its page to the
 * quiz). Null when the subject has no such document yet.
 */
export async function findAssignmentFile(event: CalEvent): Promise<DbFile | null> {
  if (!isCanvasDeadline(event)) return null;
  const files = (await getFilesForSubject(event.subjectId)).filter(
    (f) => f.category === "assignment" || f.category === "quiz",
  );
  const docs = await Promise.all(
    files.map(async (file) => {
      const md = await readCourseFile(file.relative_path).catch(() => "");
      return {
        file,
        url: file.source_url || CANVAS_LINK.exec(md)?.[1] || null,
        title: TITLE.exec(md)?.[1] ?? null,
      };
    }),
  );
  const byUrl = event.url ? docs.find((d) => d.url === event.url) : undefined;
  if (byUrl) return byUrl.file;
  return docs.find((d) => d.title != null && sameTitle(d.title, event.title))?.file ?? null;
}
