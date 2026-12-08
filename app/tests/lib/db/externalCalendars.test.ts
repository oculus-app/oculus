import { afterAll, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Database as SQLite } from "bun:sqlite";
import type Database from "@tauri-apps/plugin-sql";

const invoked: { cmd: string; args: unknown }[] = [];
const tauri = { ...(await import("@tauri-apps/api/core")) };
mock.module("@tauri-apps/api/core", () => ({
  ...tauri,
  invoke: async (cmd: string, args: unknown) => {
    invoked.push({ cmd, args });
  },
}));

const connection = await import("@/lib/db/connection");
const store = await import("@/lib/db/externalCalendars");
const { createLocalEvent, updateLocalEvent } = await import("@/lib/db/localEvents");

/** The schema as the app migrates it: `local_events` (22), the sync tables
 *  (78) and the export slot (79). */
function migration(version: number): string {
  const rust = readFileSync(new URL("../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const at = rust.indexOf(`version: ${version},`);
  const start = rust.indexOf('r#"', at) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}

const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT)");
sqlite.exec(migration(22));
sqlite.exec(migration(78));
sqlite.exec(migration(79));
const db = spyOn(connection, "getDb").mockResolvedValue({
  execute: async (sql: string, bindings: (string | number | null)[] = []) => {
    const result = sqlite.query(sql).run(...bindings);
    return { rowsAffected: result.changes, lastInsertId: Number(result.lastInsertRowid) };
  },
  select: async (sql: string, bindings: (string | number | null)[] = []) => sqlite.query(sql).all(...bindings),
} as unknown as Database);
afterAll(() => { db.mockRestore(); sqlite.close(); });

const row = (id: number) => sqlite.query("SELECT * FROM external_calendars WHERE id = ?").get(id) as Record<string, unknown>;

test("calendars are added, listed with their event counts, edited field by field and removed with their rows", async () => {
  const link = await store.insertExternalCalendar({ source: "link", name: "University timetable", color: "indigo", role: "import" });
  const mac = await store.insertExternalCalendar({
    source: "mac", externalId: "EK-1", name: "Work shifts", account: "Google · sam@example.com",
    color: "amber", role: "import", agentVisible: true,
  });
  const out = await store.insertExternalCalendar({
    source: "mac", externalId: "EK-2", name: "Oculus Deadlines", color: "rose", role: "export", exportLayers: ["due"], exportSlot: "deadlines",
  });
  sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES
    ('ext_${mac}_a', ${mac}, 'Shift', '2026-10-14T07:00:00Z'), ('ext_${mac}_b', ${mac}, 'Shift', '2026-10-15T07:00:00Z'),
    ('ext_${link}_a', ${link}, 'Lecture', '2026-10-14T01:00:00Z')`);
  sqlite.exec(`INSERT INTO calendar_exports (calendar_id, oculus_id, external_id, fingerprint) VALUES (${out}, 'local_1', 'EKE-1', 'f')`);

  const listed = await store.listExternalCalendars();
  expect(listed.map((c) => [c.source, c.name, c.event_count])).toEqual([
    ["link", "University timetable", 1],
    ["mac", "Work shifts", 2],
    ["mac", "Oculus Deadlines", 0],
  ]);
  expect(listed[1]).toMatchObject({ external_id: "EK-1", account: "Google · sam@example.com", agent_visible: 1 });
  expect(listed[2]).toMatchObject({ export_layers: '["due"]', export_slot: "deadlines" });
  expect(listed[1].export_slot).toBeNull();
  await expect(
    store.insertExternalCalendar({ source: "mac", externalId: "EK-3", name: "Oculus Deadlines", color: "rose", role: "export", exportSlot: "deadlines" }),
  ).rejects.toThrow();

  await store.updateExternalCalendar(mac, { name: "Shifts", color: "rose" });
  expect(row(mac)).toMatchObject({ name: "Shifts", color: "rose", role: "import", agent_visible: 1 });
  await store.updateExternalCalendar(mac, { role: "off", agentVisible: false });
  expect(row(mac)).toMatchObject({ name: "Shifts", role: "off", agent_visible: 0 });
  await store.updateExternalCalendar(mac, {});

  await store.setExternalCalendarError(link, "Oculus couldn't read that calendar");
  expect(row(link).last_error).toBe("Oculus couldn't read that calendar");
  expect(sqlite.query("SELECT COUNT(*) AS n FROM external_events WHERE calendar_id = ?").get(link)).toEqual({ n: 1 });

  await store.deleteExternalCalendar(out);
  await store.deleteExternalCalendar(mac);
  expect(row(mac)).toBeNull();
  expect(sqlite.query("SELECT COUNT(*) AS n FROM external_events WHERE calendar_id = ?").get(mac)).toEqual({ n: 0 });
  expect(sqlite.query("SELECT COUNT(*) AS n FROM calendar_exports").get()).toEqual({ n: 0 });
});

test("the calendar reads only imported calendars' events, with their calendar", async () => {
  sqlite.exec("DELETE FROM external_events; DELETE FROM external_calendars");
  const on = await store.insertExternalCalendar({ source: "link", name: "Timetable", color: "teal", role: "import" });
  const off = await store.insertExternalCalendar({ source: "mac", externalId: "EK-3", name: "Birthdays", color: "rose", role: "off" });
  sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at, all_day) VALUES
    ('ext_${on}_b', ${on}, 'Later', '2026-10-15T01:00:00Z', 0), ('ext_${on}_a', ${on}, 'Sooner', '2026-10-14T13:00:00Z', 1),
    ('ext_${off}_a', ${off}, 'Hidden', '2026-10-14T01:00:00Z', 0)`);
  const events = await store.getImportedEvents();
  expect(events.map((e) => [e.title, e.calendar_id, e.calendar_name, e.calendar_color, e.all_day])).toEqual([
    ["Sooner", on, "Timetable", "teal", 1],
    ["Later", on, "Timetable", "teal", 0],
  ]);
});

test("replacing a calendar's events goes to Rust's transaction", async () => {
  const events = [{
    id: "ext_3_a", title: "Shift", start_at: "2026-10-14T07:00:00Z", end_at: null,
    all_day: false, location: null, description: null, url: null,
  }];
  await store.replaceExternalEvents(3, events);
  expect(invoked).toEqual([{ cmd: "external_events_replace", args: { calendarId: 3, events } }]);
});

test("a note is stamped when written and on every edit", async () => {
  const input = { subjectId: null, kind: "note", title: "Call", startAt: "2026-10-14T07:00:00Z", endAt: null, allDay: false, notes: null };
  const id = await createLocalEvent(input);
  const stamp = () => (sqlite.query("SELECT updated_at FROM local_events WHERE id = ?").get(id) as { updated_at: string | null }).updated_at;
  expect(stamp()).not.toBeNull();
  sqlite.exec("UPDATE local_events SET updated_at = NULL");
  await updateLocalEvent(id, { ...input, title: "Call back" });
  expect(stamp()).not.toBeNull();
});

test("a pulled write lands only while the note is as it was read", async () => {
  const { getLocalEvents, updateLocalEventIfUnchanged, deleteLocalEventIfUnchanged } = await import("@/lib/db/localEvents");
  const input = { subjectId: null, kind: "note", title: "Revise", startAt: "2026-10-16T01:00:00Z", endAt: null, allDay: false, notes: null };
  const id = await createLocalEvent(input);
  const read = async () => (await getLocalEvents()).find((r) => r.id === id)!;
  const title = () => (sqlite.query("SELECT title FROM local_events WHERE id = ?").get(id) as { title: string } | null)?.title;

  const seen = await read();
  await updateLocalEvent(id, { ...input, title: "Edited in Oculus" });
  expect(await updateLocalEventIfUnchanged(id, { ...input, title: "From Calendar" }, seen)).toBe(false);
  expect(await deleteLocalEventIfUnchanged(id, seen)).toBe(false);
  expect(title()).toBe("Edited in Oculus");

  const fresh = await read();
  expect(await updateLocalEventIfUnchanged(id, { ...input, title: "From Calendar" }, fresh)).toBe(true);
  expect(title()).toBe("From Calendar");
  expect(await deleteLocalEventIfUnchanged(id, await read())).toBe(true);
  expect(title()).toBeUndefined();
});
