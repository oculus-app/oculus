import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type Database from "@tauri-apps/plugin-sql";
import * as core from "@tauri-apps/api/core";

// `syncCalendars` over a seeded database, off macOS (so only calendar links
// run): what it records in the store and in `settings`, and the switch.

function migration(version: number): string {
  const rust = readFileSync(new URL("../../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const start = rust.indexOf('r#"', rust.indexOf(`version: ${version},`)) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}
const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE local_events (id INTEGER PRIMARY KEY)");
sqlite.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
sqlite.exec(migration(78));
sqlite.exec(migration(79));

const previous = Object.getOwnPropertyDescriptors(globalThis);
const restores: (() => void)[] = [];
let cal: typeof import("@/lib/planning/calendar");
let initial: ReturnType<typeof import("@/stores/planning/calendarSyncStore").useCalendarSyncStore.getState>;

beforeAll(async () => {
  Object.defineProperty(globalThis, "navigator", { value: { platform: "Win32" }, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: { dispatchEvent: () => true }, configurable: true, writable: true });
  const connection = await import("@/lib/db/connection");
  const db = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) => sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  const invoke = spyOn(core, "invoke").mockImplementation((async (command: string) => {
    if (command === "calendar_link_fetch") throw "the server answered HTTP 500";
    throw new Error(`unexpected ${command}`);
  }) as typeof core.invoke);
  restores.push(() => db.mockRestore(), () => invoke.mockRestore());
  cal = await import("@/lib/planning/calendar");
  initial = cal.useCalendarSyncStore.getState();
});

beforeEach(() => {
  sqlite.exec("DELETE FROM external_events; DELETE FROM external_calendars; DELETE FROM settings;");
  sqlite.exec(`INSERT INTO external_calendars (id, source, name, color, role) VALUES (1, 'link', 'Timetable', 'indigo', 'import')`);
  sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES ('ext_1_a', 1, 'Lecture', '2026-10-15T01:00:00Z')`);
  cal.useCalendarSyncStore.setState(initial, true);
});

afterAll(() => {
  for (const restore of restores) restore();
  sqlite.close();
  for (const name of ["navigator", "window"] as const) {
    if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const setting = (key: string) => (sqlite.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null)?.value;

describe("a calendar sync", () => {
  test("a failed run is recorded on its row, keeps the events and lands in the store", async () => {
    const before = Date.now();
    const running = cal.syncCalendars("links");
    expect(cal.useCalendarSyncStore.getState().syncing).toBe(true);
    expect(await running).toEqual(["Timetable: the server answered HTTP 500"]);
    const s = cal.useCalendarSyncStore.getState();
    expect(s).toMatchObject({ syncing: false, error: "Timetable: the server answered HTTP 500" });
    expect(s.lastSyncedAt).toBeGreaterThanOrEqual(before);
    expect(s.linksSyncedAt).toBe(s.lastSyncedAt);
    expect(sqlite.query("SELECT last_error FROM external_calendars").get()).toEqual({ last_error: "the server answered HTTP 500" });
    expect(sqlite.query("SELECT COUNT(*) AS n FROM external_events").get()).toEqual({ n: 1 });
  });

  test("a mac run leaves the last link refresh alone", async () => {
    await cal.syncCalendars("mac");
    const s = cal.useCalendarSyncStore.getState();
    expect(s.lastSyncedAt).not.toBeNull();
    expect(s.linksSyncedAt).toBeNull();
    expect(s.error).toBeNull();
  });

  test("the last finished time round-trips through settings", async () => {
    await cal.syncCalendars("links");
    const at = cal.useCalendarSyncStore.getState().lastSyncedAt!;
    expect(setting("calendar.lastSyncedAt")).toBe(String(at));
    cal.useCalendarSyncStore.setState(initial, true);
    expect(cal.useCalendarSyncStore.getState().lastSyncedAt).toBeNull();
    await cal.useCalendarSyncStore.getState().load();
    expect(cal.useCalendarSyncStore.getState().lastSyncedAt).toBe(at);
  });
});

describe("Sync automatically", () => {
  test("is on when unset", async () => {
    await cal.useCalendarSyncStore.getState().load();
    expect(cal.getCalendarAutoSync()).toBe(true);
  });

  test("turning it off is read at once by the triggers, saved, and read back at launch", async () => {
    const saving = cal.setCalendarAutoSync(false);
    expect(cal.getCalendarAutoSync()).toBe(false);
    expect(cal.autoSyncCalendars("links")).toBeNull();
    await saving;
    expect(setting("calendar.autoSync")).toBe("off");
    cal.useCalendarSyncStore.setState(initial, true);
    await cal.useCalendarSyncStore.getState().load();
    expect(cal.getCalendarAutoSync()).toBe(false);
    await cal.setCalendarAutoSync(true);
    expect(await cal.autoSyncCalendars("links")).toEqual(["Timetable: the server answered HTTP 500"]);
  });
});
