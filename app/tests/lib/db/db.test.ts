import { afterAll, expect, spyOn, test } from "bun:test";
import * as core from "@tauri-apps/api/core";
import { Database as SQLite } from "bun:sqlite";
import Database from "@tauri-apps/plugin-sql";
import { listSyncedMarkdown, searchLibraryFiles, searchPageText } from "@/lib/db/search";
import { getDb, getSubjects, getSyncRunSummaries, setParseStatus } from "@/lib/db";

const sqlite = new SQLite(":memory:");
const fakeDb = {
  select: async (sql: string, bindings: Array<string | number> = []) => sqlite.query(sql).all(...bindings),
  execute: async (sql: string, bindings: Array<string | number> = []) => {
    const result = sqlite.query(sql).run(...bindings);
    return { rowsAffected: result.changes };
  },
} as unknown as Database;
afterAll(() => sqlite.close());

test("concurrent database users share initialization and recover from failed URL or load", async () => {
  const windowsUrl = "sqlite:C:\\Users\\x\\Oculus\\.oculus\\oculus.db";
  let rejectLoad!: (error: Error) => void;
  let loadCalled!: () => void;
  const loadReady = new Promise<void>((resolve) => { loadCalled = resolve; });
  const load = spyOn(Database, "load").mockImplementationOnce(() => {
    loadCalled();
    return new Promise((_, reject) => {
      rejectLoad = reject;
    });
  }).mockResolvedValue(fakeDb);
  const invoke = spyOn(core, "invoke")
    .mockRejectedValueOnce(new Error("ipc unavailable"))
    .mockResolvedValueOnce("" as string)
    .mockResolvedValue(windowsUrl);
  try {
    // A rejected `get_db_url` leaves `_db` uncached and never calls `Database.load`.
    const ipcFirst = getDb();
    const ipcSecond = getDb();
    expect(ipcFirst).toBe(ipcSecond);
    expect((await Promise.allSettled([ipcFirst, ipcSecond])).every((r) => r.status === "rejected")).toBe(true);
    expect(load).toHaveBeenCalledTimes(0);

    // An empty URL also rejects without caching `_db`.
    await expect(getDb()).rejects.toThrow("empty database URL");
    expect(load).toHaveBeenCalledTimes(0);

    // A valid URL is forwarded to `Database.load`, and a load failure recovers on retry.
    const first = getDb();
    const second = getDb();
    expect(first).toBe(second);
    await loadReady;
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenLastCalledWith(windowsUrl);
    const rejected = Promise.allSettled([first, second]);
    rejectLoad(new Error("unavailable"));
    expect((await rejected).every((result) => result.status === "rejected")).toBe(true);

    const retry = getDb();
    expect(getDb()).toBe(retry);
    expect(await retry).toBe(fakeDb);
    expect(await getDb()).toBe(fakeDb);
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith(windowsUrl);
  } finally {
    invoke.mockRestore();
    load.mockRestore();
  }
});

test("subject sync aggregation preserves latest completed runs, term ordering and selection", async () => {
  sqlite.exec(`CREATE TABLE subjects (
    id INTEGER PRIMARY KEY, code TEXT, name TEXT, term_name TEXT, term_sort TEXT,
    workflow_state TEXT, selected INTEGER, is_current INTEGER,
    last_synced_at TEXT, created_at TEXT, kind TEXT NOT NULL DEFAULT 'subject'
  ); CREATE TABLE sync_runs (status TEXT, finished_at TEXT, subject_codes TEXT);
  INSERT INTO subjects VALUES
    (1, 'A', 'Alpha', '2026 Semester 2', '2026-07', 'available', 0, 0, 'stale', '', 'subject'),
    (2, 'B', 'Beta', '2026 Summer Term', '2026-01', 'available', 1, 1, 'stale', '', 'subject'),
    (3, 'C', 'Closed', '2027 Semester 1', '2027-03', 'completed', 1, 1, NULL, '', 'subject'),
    (4, 'D', 'Delta', '2026 Semester 2', '2026-07', 'available', 1, 0, NULL, '', 'subject'),
    (5, 'E', 'Empty', NULL, NULL, 'available', 0, 0, NULL, '', 'subject'),
    (-100, 'My Drive', 'My Drive', NULL, NULL, 'reserved', 0, 0, NULL, '', 'top');
  INSERT INTO sync_runs VALUES
    ('completed', '2026-01-01', '["A", "B"]'),
    ('completed', '2026-02-01', '["A", "A"]'),
    ('failed', '2026-03-01', '["A", "D"]'),
    ('running', '2026-04-01', '["D"]'),
    ('completed', '2026-05-01', NULL),
    ('completed', '2026-06-01', '[]');`);
  const rows = await getSubjects();
  expect(rows.map((row) => row.id)).toEqual([1, 4, 3, 2, 5]);
  expect(rows.map((row) => row.last_synced_at)).toEqual([
    "2026-02-01", null, null, "2026-01-01", null,
  ]);
  expect(rows.map((row) => row.is_current)).toEqual([true, true, false, false, false]);
  expect(rows.map((row) => row.selected)).toEqual([false, true, true, true, false]);
});


test("parse persistence reports missing rows and stamps successful parses", async () => {
  sqlite.exec(`CREATE TABLE files (
    subject_id INTEGER, relative_path TEXT, parse_status TEXT, parsed_at TEXT
  ); INSERT INTO files VALUES (1, 'a.pdf', NULL, NULL);`);
  expect(await setParseStatus(1, "missing.pdf", "running")).toBe(false);
  expect(await setParseStatus(1, "a.pdf", "running")).toBe(true);
  expect(sqlite.query("SELECT parse_status, parsed_at FROM files").get())
    .toEqual({ parse_status: "running", parsed_at: null });
  expect(await setParseStatus(1, "a.pdf", "quality")).toBe(true);
  expect(sqlite.query("SELECT parse_status, parsed_at FROM files").get())
    .toMatchObject({ parse_status: "quality", parsed_at: expect.any(String) });
});


test("library PDF search filters before the limit and matches filename plus subject", async () => {
  sqlite.exec(`DROP TABLE files;
    CREATE TABLE files (id INTEGER PRIMARY KEY, subject_id INTEGER, filename TEXT,
      relative_path TEXT, file_type TEXT, category TEXT, last_accessed_at TEXT);
    INSERT INTO files VALUES
      (1, 2, 'algebra-notes.md', 'courses/B/notes.md', 'md', 'document', '2026-10-20'),
      (2, 2, 'algebra-workshop.pdf', 'courses/B/workshop.pdf', 'pdf', 'file', '2026-10-19'),
      (3, 2, 'algebra-lecture.pdf', 'courses/B/lecture.pdf', 'pdf', 'upload', '2026-10-18'),
      (4, 1, 'geometry.pdf', 'courses/A/geometry.pdf', 'pdf', 'file', NULL);`);
  const pdfs = (query: string, limit = 30) => searchLibraryFiles(query, limit, { fileType: 'pdf' });
  expect((await pdfs('', 1)).map(file => file.id)).toEqual([2]);
  expect((await pdfs('B algebra')).map(file => file.id)).toEqual([2, 3]);
  expect((await pdfs('workshop B')).map(file => file.id)).toEqual([2]);
  expect(await pdfs('notes')).toEqual([]);
  expect((await searchLibraryFiles('notes')).map(file => file.id)).toEqual([1]);
  expect(await pdfs('%')).toEqual([]);
  expect((await pdfs('geometry'))[0]).toMatchObject({ subject_code: 'A', relative_path: 'courses/A/geometry.pdf' });
});


test("a job's history link includes its older run without duplicating recent rows", async () => {
  sqlite.exec(`DROP TABLE sync_runs;
    CREATE TABLE sync_runs (id INTEGER PRIMARY KEY, started_at TEXT, status TEXT);
    CREATE TABLE sync_run_files (id INTEGER PRIMARY KEY, run_id INTEGER, action TEXT);
    INSERT INTO sync_runs VALUES (1, '2026-01-01', 'completed'), (2, '2026-02-01', 'completed'), (3, '2026-03-01', 'running');
    INSERT INTO sync_run_files VALUES (1, 1, 'new'), (2, 1, 'updated'), (3, 3, 'unchanged');`);
  expect((await getSyncRunSummaries(1)).map((run) => run.id)).toEqual([3]);
  const linked = await getSyncRunSummaries(1, 1);
  expect(linked.map((run) => run.id)).toEqual([3, 1]);
  expect(linked[1]).toMatchObject({ new_count: 1, updated_count: 1, file_count: 2 });
  expect((await getSyncRunSummaries(1, 3)).map((run) => run.id)).toEqual([3]);
});


test("page text search returns each file's best page, honours scope, and throws on SQL errors", async () => {
  sqlite.exec(`DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS subjects; DROP TABLE IF EXISTS pages;
    CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT, is_current INTEGER);
    CREATE TABLE files (id INTEGER PRIMARY KEY, subject_id INTEGER, relative_path TEXT, filename TEXT, category TEXT);
    CREATE TABLE pages (id INTEGER PRIMARY KEY, file_id INTEGER, page_no INTEGER, markdown TEXT);
    CREATE VIRTUAL TABLE pages_fts USING fts5(markdown, content='pages', content_rowid='id');
    INSERT INTO subjects VALUES (1, 'MAST', 1), (2, 'OTHER', 1);
    INSERT INTO files VALUES (1, 1, 'a/slides.pdf', 'slides.pdf', 'file'), (2, 1, 'a/sheet.pdf', 'sheet.pdf', 'file'),
      (3, 2, 'b/other.pdf', 'other.pdf', 'file');
    INSERT INTO pages VALUES
      (1, 1, 5, 'intro to limits'),
      (2, 1, 171, 'partial fractions partial fractions partial fractions'),
      (3, 1, 172, 'a note on partial fractions and much other unrelated filler text here'),
      (4, 2, 4, 'use partial fractions for some'),
      (5, 3, 9, 'partial fractions in another subject');
    INSERT INTO pages_fts(rowid, markdown) SELECT id, markdown FROM pages;`);
  const hits = await searchPageText("partial fractions", 10);
  expect(hits.map((h) => [h.file_id, h.page_no])).toEqual(expect.arrayContaining([[1, 171], [2, 4], [3, 9]]));
  expect(hits).toHaveLength(3);
  expect((await searchPageText("partial fractions", 10, { subjectId: 2 })).map((h) => h.file_id)).toEqual([3]);
  expect(await searchPageText("partial fractions", 1)).toHaveLength(1);
  expect(hits.find((h) => h.file_id === 1)?.text).toBe("partial fractions partial fractions partial fractions");
  sqlite.exec("DROP TABLE pages_fts");
  await expect(searchPageText("partial fractions")).rejects.toThrow();
});

test("synced Ed markdown lists this term first and honours the subject", async () => {
  sqlite.exec(`DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS subjects;
    CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT, is_current INTEGER);
    CREATE TABLE files (id INTEGER PRIMARY KEY, subject_id INTEGER, relative_path TEXT, filename TEXT, category TEXT, file_type TEXT);
    INSERT INTO subjects VALUES (1, 'OLD', 0), (2, 'NEW', 1);
    INSERT INTO files VALUES (1, 1, 'old/0001-a.md', '0001-a.md', 'ed', 'md'), (2, 2, 'new/0002-b.md', '0002-b.md', 'ed', 'md'),
      (3, 2, 'new/0001-a.md', '0001-a.md', 'ed', 'md'), (4, 2, 'new/l.md', 'l.md', 'lessons', 'md'),
      (5, 2, 'new/x.py', 'x.py', 'lessons', 'py');`);
  expect((await listSyncedMarkdown("ed")).map((f) => f.id)).toEqual([3, 2, 1]);
  expect((await listSyncedMarkdown("ed", 1)).map((f) => f.subject_code)).toEqual(["OLD"]);
  expect((await listSyncedMarkdown("lessons")).map((f) => f.id)).toEqual([4]);
});
