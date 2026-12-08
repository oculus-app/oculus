import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type Database from "@tauri-apps/plugin-sql";
import * as core from "@tauri-apps/api/core";
import type { ExternalEventData } from "@/lib/db";
import type { MacCalendarEvent, MacCalendarInfo } from "@/lib/planning/calendar";

// Calendar raises its change notice every few minutes with nothing visible
// changed, so a refresh that finds the stored events must write nothing and
// raise no CALENDAR_UPDATED_EVENT. `external_events_replace` is stood in by
// the rule `store::replace_external_events` keeps (tested in Rust).

function migration(version: number): string {
  const rust = readFileSync(new URL("../../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const start = rust.indexOf('r#"', rust.indexOf(`version: ${version},`)) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}
const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE local_events (id INTEGER PRIMARY KEY)");
sqlite.exec(migration(78));
sqlite.exec(migration(79));

const COLUMNS = ["id", "title", "start_at", "end_at", "all_day", "location", "description", "url"] as const;
const key = (e: Record<string, unknown>) => COLUMNS.map((c) => (c === "all_day" ? Number(!!e[c]) : (e[c] ?? null))).join("\u0001");

/** `store::replace_external_events`: false and no write when nothing changed. */
function replace(calendarId: number, events: ExternalEventData[]): boolean {
  const stored = sqlite.query("SELECT * FROM external_events WHERE calendar_id = ? ORDER BY id").all(calendarId) as Record<string, unknown>[];
  const { last_error } = sqlite.query("SELECT last_error FROM external_calendars WHERE id = ?").get(calendarId) as { last_error: string | null };
  const next = [...new Map(events.map((e) => [e.id, e])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (last_error === null && stored.map(key).join("\n") === next.map((e) => key(e as unknown as Record<string, unknown>)).join("\n")) return false;
  writes.push("replace");
  sqlite.query("DELETE FROM external_events WHERE calendar_id = ?").run(calendarId);
  for (const e of next) {
    sqlite.query(`INSERT INTO external_events (id, calendar_id, title, start_at, end_at, all_day, location, description, url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(e.id, calendarId, e.title, e.start_at, e.end_at, e.all_day ? 1 : 0, e.location, e.description, e.url);
  }
  sqlite.query("UPDATE external_calendars SET synced_at = datetime('now'), last_error = NULL WHERE id = ?").run(calendarId);
  return true;
}

const previous = Object.getOwnPropertyDescriptors(globalThis);
const writes: string[] = [];
let updated = 0;
let remote: MacCalendarInfo[] = [];
let macEvents: { events: MacCalendarEvent[]; missing: string[] } = { events: [], missing: [] };
let linkFetch: (id: number) => { events: ExternalEventData[]; truncated: boolean } = () => ({ events: [], truncated: false });
const restores: (() => void)[] = [];
let cal: typeof import("@/lib/planning/calendar");

beforeAll(async () => {
  Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel" }, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", {
    value: { dispatchEvent: (e: Event) => (e.type === "oculus:calendar-updated" && updated++, true) },
    configurable: true,
    writable: true,
  });
  const connection = await import("@/lib/db/connection");
  const db = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      writes.push(sql.trim().split(/\s+/)[0]);
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) => sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  const invoke = spyOn(core, "invoke").mockImplementation((async (command: string, args?: Record<string, unknown>) => {
    if (command === "mac_calendar_status") return "full";
    if (command === "mac_calendar_list") return remote;
    if (command === "mac_calendar_events") return macEvents;
    if (command === "calendar_link_fetch") return linkFetch(args!.calendarId as number);
    if (command === "external_events_replace") return replace(args!.calendarId as number, args!.events as ExternalEventData[]);
    throw new Error(`unexpected ${command}`);
  }) as typeof core.invoke);
  restores.push(() => db.mockRestore(), () => invoke.mockRestore());
  cal = await import("@/lib/planning/calendar");
});

beforeEach(() => {
  sqlite.exec("DELETE FROM external_events; DELETE FROM external_calendars;");
  sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, color, role, synced_at) VALUES
    (1, 'mac', 'EK-work', 'Work', 'green', 'import', 'before'),
    (2, 'mac', 'EK-home', 'Home', 'amber', 'off', 'before'),
    (3, 'link', NULL, 'Timetable', 'indigo', 'import', 'before')`);
  remote = [info("EK-work", "Work"), info("EK-home", "Home")];
  macEvents = { events: [shift("Shift")], missing: [] };
  linkFetch = () => ({ events: [lecture("Lecture")], truncated: false });
});

afterAll(() => {
  for (const restore of restores) restore();
  sqlite.close();
  for (const name of ["navigator", "window"] as const) {
    if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const info = (identifier: string, title: string): MacCalendarInfo => ({
  identifier, title, sourceTitle: "iCloud", sourceType: "caldav", account: "iCloud", color: null, allowsContentModifications: true,
});
const shift = (title: string): MacCalendarEvent => ({
  calendarIdentifier: "EK-work", occurrenceKey: "a", title, startAt: "2026-10-16T01:00:00Z", endAt: "2026-10-16T02:00:00Z",
  allDay: false, location: null, description: null, url: null,
});
const lecture = (title: string): ExternalEventData => ({
  id: "ext_3_x", title, start_at: "2026-10-15T01:00:00Z", end_at: null, all_day: false, location: null, description: null, url: null,
});
/** Brings every row up to date, then forgets what that wrote. */
async function settled() {
  await cal.refreshMacCalendars();
  await cal.refreshLinkCalendars();
  writes.length = 0;
  updated = 0;
}
const row = (id: number) => sqlite.query("SELECT last_error, synced_at FROM external_calendars WHERE id = ?").get(id) as { last_error: string | null; synced_at: string };

describe("a refresh that finds nothing new", () => {
  test("the Mac import writes nothing and stays quiet", async () => {
    await settled();
    const stamped = row(1).synced_at;
    await cal.refreshMacCalendars();
    expect(writes).toEqual([]);
    expect(updated).toBe(0);
    expect(row(1).synced_at).toBe(stamped);
  });

  test("calendar links write nothing and stay quiet", async () => {
    await settled();
    expect(await cal.refreshLinkCalendars()).toEqual([]);
    expect(writes).toEqual([]);
    expect(updated).toBe(0);
  });

  test("an error the row already shows is not written again", async () => {
    await settled();
    macEvents = { events: [], missing: ["EK-work"] };
    linkFetch = () => {
      throw "timed out";
    };
    await cal.refreshMacCalendars();
    await cal.refreshLinkCalendars();
    expect(updated).toBe(2);
    writes.length = 0;
    updated = 0;
    await cal.refreshMacCalendars();
    expect(await cal.refreshLinkCalendars()).toEqual(["Timetable: timed out"]);
    expect(writes).toEqual([]);
    expect(updated).toBe(0);
  });
});

describe("a refresh that finds a change", () => {
  test("a changed event writes and notifies once", async () => {
    await settled();
    macEvents = { events: [shift("Shift moved")], missing: [] };
    await cal.refreshMacCalendars();
    expect(writes).toEqual(["replace"]);
    expect(updated).toBe(1);
  });

  test("an error that clears writes and notifies", async () => {
    await settled();
    sqlite.exec(`UPDATE external_calendars SET last_error = 'offline' WHERE id IN (1, 3)`);
    await cal.refreshMacCalendars();
    await cal.refreshLinkCalendars();
    expect(writes).toEqual(["replace", "replace"]);
    expect([row(1).last_error, row(3).last_error]).toEqual([null, null]);
    expect(updated).toBe(2);
  });

  test("a new error writes and notifies", async () => {
    await settled();
    macEvents = { events: [], missing: ["EK-work"] };
    await cal.refreshMacCalendars();
    expect(writes).toEqual(["UPDATE"]);
    expect(row(1).last_error).toBe(`Calendar can't find "Work"`);
    expect(updated).toBe(1);
  });

  test("a calendar added in Calendar is listed and notifies, with no import write", async () => {
    await settled();
    remote = [...remote, info("EK-gym", "Gym")];
    await cal.refreshMacCalendars();
    expect(writes).toEqual(["INSERT"]);
    expect(updated).toBe(1);
  });
});
