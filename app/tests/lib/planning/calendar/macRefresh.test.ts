import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type Database from "@tauri-apps/plugin-sql";
import * as core from "@tauri-apps/api/core";
import type { MacCalendarInfo } from "@/lib/planning/calendar";

// The Mac import's refresh over a seeded database, with EventKit's commands
// stood in: what it lists, what it imports and what it leaves alone.

function migration(version: number): string {
  const rust = readFileSync(new URL("../../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const start = rust.indexOf('r#"', rust.indexOf(`version: ${version},`)) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}
const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE local_events (id INTEGER PRIMARY KEY)");
sqlite.exec(migration(78));

const previous = Object.getOwnPropertyDescriptors(globalThis);
const calls: string[] = [];
const remote: MacCalendarInfo[] = [];
let events: unknown = { events: [], missing: [] };
const restores: (() => void)[] = [];
let mac: typeof import("@/lib/planning/calendar");
let list: typeof import("@/lib/db").listExternalCalendars;

beforeAll(async () => {
  Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel" }, configurable: true, writable: true });
  const connection = await import("@/lib/db/connection");
  const db = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) => sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  const invoke = spyOn(core, "invoke").mockImplementation((async (command: string, args?: Record<string, unknown>) => {
    calls.push(command);
    if (command === "mac_calendar_status") return "full";
    if (command === "mac_calendar_list") return remote;
    if (command === "mac_calendar_events") return events;
    if (command === "external_events_replace") {
      sqlite.query("DELETE FROM external_events WHERE calendar_id = ?").run(args!.calendarId as number);
      return null;
    }
    throw new Error(`unexpected ${command}`);
  }) as typeof core.invoke);
  restores.push(() => db.mockRestore(), () => invoke.mockRestore());
  mac = await import("@/lib/planning/calendar");
  ({ listExternalCalendars: list } = await import("@/lib/db"));
});

beforeEach(() => {
  calls.length = 0;
  sqlite.exec("DELETE FROM external_events; DELETE FROM external_calendars;");
});

afterAll(() => {
  for (const restore of restores) restore();
  sqlite.close();
  const nav = previous.navigator;
  if (nav) Object.defineProperty(globalThis, "navigator", nav);
  else Reflect.deleteProperty(globalThis, "navigator");
});

const info = (identifier: string, title: string): MacCalendarInfo => ({
  identifier, title, sourceTitle: "iCloud", sourceType: "caldav", account: "iCloud", color: null, allowsContentModifications: true,
});
const rows = () => sqlite.query("SELECT id, external_id, role, last_error FROM external_calendars ORDER BY id").all();

describe("the Mac import", () => {
  test("a calendar EventKit can't find keeps its events and says why", async () => {
    sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, color, role) VALUES (1, 'mac', 'EK-1', 'Work', 'green', 'import')`);
    sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES ('ext_1_a', 1, 'Shift', '2026-10-16T01:00:00Z')`);
    events = { events: [], missing: ["EK-1"] };
    await mac.fetchMacCalendarRows(await list());
    expect(sqlite.query("SELECT COUNT(*) AS n FROM external_events").get()).toEqual({ n: 1 });
    expect(rows()).toEqual([{ id: 1, external_id: "EK-1", role: "import", last_error: `Calendar can't find "Work"` }]);
    expect(calls).not.toContain("external_events_replace");
  });
});
