import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import type Database from "@tauri-apps/plugin-sql";
import { dayBounds, heatWeeks, loadDayActivity, shapeDay, unlistedTime, type DayRows } from "@/lib/activity/usage";

// Home's day view reads one local day from the tables the app already writes.
// The fixtures hold only the columns the reads touch; stamps are written from
// local times, so the test holds in any time zone.

const sqlite = new SQLite(":memory:");
sqlite.exec(`
  CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT NOT NULL);
  CREATE TABLE usage_hours (hour TEXT PRIMARY KEY, open_seconds INTEGER NOT NULL DEFAULT 0, active_seconds INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE usage_context_hours (hour TEXT NOT NULL, kind TEXT NOT NULL, subject_id INTEGER NOT NULL DEFAULT 0, active_seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (hour, kind, subject_id));
  CREATE TABLE lectures (id TEXT PRIMARY KEY, subject_id INTEGER NOT NULL, title TEXT NOT NULL, last_watched_at TEXT);
  CREATE TABLE files (id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL, filename TEXT NOT NULL, relative_path TEXT NOT NULL, last_accessed_at TEXT);
  CREATE TABLE document_versions (id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE harness_threads (id INTEGER PRIMARY KEY, title TEXT, subject_id INTEGER, parent_thread_id INTEGER);
  CREATE TABLE harness_items (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE revision_items (id INTEGER PRIMARY KEY, subject_id INTEGER);
  CREATE TABLE revision_reviews (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, scheduled INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL);
`);

/** A local time on the test's day as the UTC stamp `datetime('now')` writes. */
const sql = (h: number, m = 0, dayOffset = 0) =>
  new Date(2026, 11, 10 + dayOffset, h, m).toISOString().slice(0, 19).replace("T", " ");
/** The same time as `revision_reviews.at` writes it: ISO with a `Z`. */
const iso = (h: number, m = 0, dayOffset = 0) => new Date(2026, 11, 10 + dayOffset, h, m).toISOString();
const DAY = "2026-12-10";

let restore = () => {};

beforeAll(async () => {
  const insert = (q: string, ...rows: unknown[][]) => {
    const st = sqlite.query(q);
    for (const r of rows) st.run(...(r as (string | number | null)[]));
  };
  insert("INSERT INTO subjects VALUES (?, ?)", [1, "COMP30027_2026_SM2"], [2, "MAST20005_2026_SM2"]);
  insert(
    "INSERT INTO usage_hours VALUES (?, ?, ?)",
    [`${DAY} 09`, 1200, 900],
    [`${DAY} 14`, 3600, 2400],
    ["2026-12-09 22", 600, 600],
  );
  insert(
    "INSERT INTO usage_context_hours VALUES (?, ?, ?, ?)",
    [`${DAY} 09`, "file", 1, 600],
    [`${DAY} 09`, "document", 1, 300],
    [`${DAY} 14`, "lecture", 1, 1800],
    [`${DAY} 14`, "chat", 0, 600],
    ["2026-12-09 22", "lecture", 2, 600],
  );
  insert(
    "INSERT INTO lectures VALUES (?, ?, ?, ?)",
    ["L21", 1, "Lecture 21: Neural networks", sql(14, 50)],
    ["L20", 1, "Lecture 20", sql(23, 30, -1)],
  );
  insert(
    "INSERT INTO files VALUES (?, ?, ?, ?, ?)",
    [10, 1, "tutorial.pdf", "Course/tutorial.pdf", sql(9, 20)],
    [11, 1, "notes.md", "notes.md", sql(8, 0, -3)],
    [12, 2, "old.pdf", "Course/old.pdf", sql(0, 0, 1)],
  );
  // Note 11 edited twice that day, and once the day after.
  insert("INSERT INTO document_versions VALUES (?, ?, ?)", [1, 11, sql(9, 40)], [2, 11, sql(9, 55)], [3, 11, sql(10, 0, 1)]);
  insert("INSERT INTO harness_threads VALUES (?, ?, ?, ?)", [100, "Backprop by hand", 1, null], [101, "Subagent", 1, 100]);
  insert(
    "INSERT INTO harness_items VALUES (?, ?, ?, ?)",
    [1, 100, "user", sql(10, 30)],
    [2, 100, "assistant", sql(10, 31)],
    [3, 100, "steer", sql(10, 35)],
    [4, 100, "user", sql(10, 0, 1)],
    [5, 101, "user", sql(10, 32)],
  );
  insert("INSERT INTO revision_items VALUES (?, ?)", [1, 2], [2, 2], [3, null]);
  // Item 1 twice (one card), item 2 once: two cards; item 3 practised.
  insert(
    "INSERT INTO revision_reviews VALUES (?, ?, ?, ?)",
    [1, 1, 1, iso(9, 5)],
    [2, 1, 1, iso(9, 6)],
    [3, 2, 1, iso(9, 7)],
    [4, 3, 0, iso(16, 0)],
    [5, 2, 1, iso(0, 0, 1)],
  );

  const connection = await import("@/lib/db/connection");
  const spy = spyOn(connection, "getDb").mockResolvedValue({
    select: async (q: string, bindings: unknown[] = []) => sqlite.query(q).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  restore = () => spy.mockRestore();
});

afterAll(() => {
  restore();
  sqlite.close();
});

describe("dayBounds", () => {
  test("is the local day in UTC, the shape datetime('now') writes", () => {
    const { start, end } = dayBounds(DAY);
    expect(start).toBe(sql(0));
    expect(end).toBe(sql(0, 0, 1));
  });
});

describe("loadDayActivity", () => {
  test("reads the day's hours, types, subjects and what was worked on, newest first", async () => {
    const day = await loadDayActivity(DAY);
    expect(day.active).toBe(3300);
    expect(day.hours[9]).toBe(900);
    expect(day.hours[14]).toBe(2400);
    expect(day.hours[22]).toBe(0);
    expect(day.types).toEqual([
      { group: "lectures", seconds: 1800 },
      { group: "files", seconds: 900 },
      { group: "chat", seconds: 600 },
    ]);
    expect(day.subjects).toEqual([
      { subjectId: 1, seconds: 2700 },
      { subjectId: 0, seconds: 600 },
    ]);

    const kinds = day.entries.map((e) => e.kind);
    expect(kinds).toEqual(["review", "lecture", "chat", "file", "file", "review"]);

    const [practice, lecture, chat, note, file, review] = day.entries;
    expect(practice).toMatchObject({ kind: "review", subjectId: null, cards: 1, practice: true });
    expect(lecture).toMatchObject({ kind: "lecture", lecture: { id: "L21", subject_code: "COMP30027_2026_SM2" } });
    // Only the student's own messages that day, and no subagent thread.
    expect(chat).toMatchObject({ kind: "chat", thread: { id: 100, title: "Backprop by hand" }, messages: 2 });
    expect(note).toMatchObject({ kind: "file", edited: true, file: { id: 11 } });
    expect(note.at).toBe(new Date(2026, 11, 10, 9, 55).getTime());
    expect(file).toMatchObject({ kind: "file", edited: false, file: { id: 10 } });
    expect(review).toMatchObject({ kind: "review", subjectId: 2, cards: 2, practice: false });
  });

  test("a day with nothing recorded is empty", async () => {
    const day = await loadDayActivity("2026-12-01");
    expect(day.active).toBe(0);
    expect(day.hours).toHaveLength(24);
    expect(day.types).toEqual([]);
    expect(day.subjects).toEqual([]);
    expect(day.entries).toEqual([]);
  });

  test("a lecture opened again later is listed on the later day only", async () => {
    const before = await loadDayActivity("2026-12-09");
    expect(before.types).toEqual([{ group: "lectures", seconds: 600 }]);
    expect(before.entries.map((e) => e.kind)).toEqual(["lecture"]);
    expect(unlistedTime(before)).toEqual({ lectures: 0, files: 0 });
  });
});

describe("shapeDay and unlistedTime", () => {
  const empty: DayRows = { hours: [], contexts: [], lectures: [], files: [], notes: [], chats: [], reviews: [] };

  test("time in lectures and files with none listed is unlisted", () => {
    const day = shapeDay(DAY, {
      ...empty,
      hours: [{ hour: `${DAY} 11`, active: 4200 }],
      contexts: [
        { kind: "lecture", subject_id: 1, active: 3000 },
        { kind: "file", subject_id: 1, active: 1200 },
      ],
    });
    expect(unlistedTime(day)).toEqual({ lectures: 3000, files: 1200 });
  });

  test("a kind with an entry has nothing unlisted", () => {
    const day = shapeDay(DAY, {
      ...empty,
      contexts: [{ kind: "lecture", subject_id: 1, active: 3000 }],
      lectures: [{ id: "L", subject_id: 1, title: "L", subject_code: "C", at: sql(11) }],
    });
    expect(unlistedTime(day)).toEqual({ lectures: 0, files: 0 });
  });
});

describe("heatWeeks", () => {
  test("fits whole 15px columns after the day labels, between a term and a year", () => {
    expect(heatWeeks(0)).toBe(12);
    expect(heatWeeks(32 + 20 * 15 - 3)).toBe(20);
    expect(heatWeeks(32 + 20 * 15 - 4)).toBe(19);
    expect(heatWeeks(5000)).toBe(53);
  });
});
