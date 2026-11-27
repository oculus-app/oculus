import { Database as SQLite } from "bun:sqlite";
import { expect, test } from "bun:test";
import { SOURCE_FOLDER_SQL, sourceFilesSql, THREAD_SOURCES_SQL } from "@/lib/db/sources";

const library = () => {
  const db = new SQLite(":memory:");
  db.run(`CREATE TABLE files (id INTEGER PRIMARY KEY, subject_id INTEGER, filename TEXT, relative_path TEXT, category TEXT)`);
  db.run(`CREATE TABLE harness_thread_sources (thread_id INTEGER, ordinal INTEGER, file_id INTEGER, path TEXT)`);
  db.run(`INSERT INTO files VALUES
    (10, 1, 'L05.pdf', 'courses/A/L05.pdf', 'file'),
    (11, 1, 'notes.md', 'courses/A/Week_3/notes.md', 'page'),
    (20, 2, 'T1.pdf', 'courses/B/T1.pdf', 'file')`);
  return db;
};

test("a saved list reads in the order it was added", () => {
  const db = library();
  db.run(`INSERT INTO harness_thread_sources VALUES (1, 1, 10, 'b'), (1, 0, NULL, 'a/'), (2, 0, NULL, 'c/')`);
  expect(db.query(THREAD_SOURCES_SQL).all(1) as unknown[]).toEqual([
    { file_id: null, path: "a/" },
    { file_id: 10, path: "b" },
  ]);
});

test("files are found by id, inside the subject unless the chat has none", () => {
  const db = library();
  const ids = (subject: number | null) =>
    (db.query(sourceFilesSql(3)).all(subject, 10, 20, 99) as { id: number }[]).map((r) => r.id).sort();
  expect(ids(1)).toEqual([10]);
  expect(ids(null)).toEqual([10, 20]);
});

test("a folder is held while a file of the subject is under it, its name matched as written", () => {
  const db = library();
  const held = (subject: number | null, path: string) => db.query(SOURCE_FOLDER_SQL).all(subject, path).length > 0;
  expect(held(1, "courses/A/Week_3/")).toBe(true);
  // `_` is no wildcard.
  expect(held(1, "courses/A/Week 3/")).toBe(false);
  expect(held(1, "courses/B/")).toBe(false);
  expect(held(null, "courses/B/")).toBe(true);
});
