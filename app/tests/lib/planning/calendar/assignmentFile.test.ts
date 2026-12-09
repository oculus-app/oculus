import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { DbFile } from "@/lib/db";
import type { CalEvent } from "@/lib/planning/calendar";

const files = [
  { id: 1, subject_id: 7, category: "assignment", relative_path: "a.md", source_url: null },
  { id: 2, subject_id: 7, category: "quiz", relative_path: "q.md", source_url: null },
  { id: 3, subject_id: 7, category: "page", relative_path: "p.md", source_url: null },
] as unknown as DbFile[];
const docs: Record<string, string> = {
  "a.md": "# Team product\n\n[Open in Canvas](https://canvas.test/courses/7/assignments/11)\n",
  "q.md": "# Week 3 Quiz\n\n[Open in Canvas](https://canvas.test/courses/7/quizzes/99)\n",
  "p.md": "# Team product\n",
};
let active = false;
const realDb = { ...(await import("@/lib/db")) };
const realCourseFiles = { ...(await import("@/lib/files/courseFiles")) };
mock.module("@/lib/db", () => ({
  ...realDb,
  getFilesForSubject: (subjectId: number) =>
    active ? Promise.resolve(files) : realDb.getFilesForSubject(subjectId),
}));
mock.module("@/lib/files/courseFiles", () => ({
  ...realCourseFiles,
  readCourseFile: (relativePath: string) =>
    active ? Promise.resolve(docs[relativePath] ?? "") : realCourseFiles.readCourseFile(relativePath),
}));
const { findAssignmentFile } = await import("@/lib/planning/calendar/assignmentFile");

beforeEach(() => {
  active = true;
});
afterEach(() => {
  active = false;
});

const due = (over: Partial<CalEvent>): CalEvent =>
  ({ id: "x", kind: "due", subjectId: 7, localId: null, title: "", url: null, ...over }) as CalEvent;

describe("findAssignmentFile", () => {
  test("matches the page whose Open in Canvas link is the deadline's URL", async () => {
    const f = await findAssignmentFile(due({ title: "Renamed", url: "https://canvas.test/courses/7/assignments/11" }));
    expect(f?.id).toBe(1);
  });

  test("falls back to the title, as a quiz's deadline links to its assignment shell", async () => {
    const f = await findAssignmentFile(due({ title: "week 3  quiz", url: "https://canvas.test/courses/7/assignments/12" }));
    expect(f?.id).toBe(2);
  });

  test("never answers for a note, an unknown title or a page that is not an assignment", async () => {
    expect(await findAssignmentFile(due({ localId: 4, title: "Team product" }))).toBeNull();
    expect(await findAssignmentFile(due({ title: "Nothing like it" }))).toBeNull();
  });
});
