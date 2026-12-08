import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type Database from "@tauri-apps/plugin-sql";
import * as tauriCore from "@tauri-apps/api/core";
import type { ExternalEventData } from "@/lib/db";

// Calendar link flows over a real SQLite schema (migrations 78, 79) and mocked
// Tauri commands: probe-before-save, X-WR-CALNAME fallback, rollback on secret
// storage failure, Change address without touching old data on failure, and
// refresh recording per-calendar errors while keeping old events.

function migration(version: number): string {
  const rust = readFileSync(new URL("../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const start = rust.indexOf('r#"', rust.indexOf(`version: ${version},`)) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}

const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE local_events (id INTEGER PRIMARY KEY)");
sqlite.exec(migration(78));
sqlite.exec(migration(79));

type InvokeHandler = (cmd: string, args?: Record<string, unknown>) => unknown;
let invokeHandler: InvokeHandler = () => {
  throw new Error("unexpected invoke");
};
const invokeLog: { cmd: string; args?: Record<string, unknown> }[] = [];

let addCalendarLink: typeof import("@/lib/planning/calendar/links").addCalendarLink;
let changeCalendarLinkAddress: typeof import("@/lib/planning/calendar/links").changeCalendarLinkAddress;
let refreshLinkCalendars: typeof import("@/lib/planning/calendar/links").refreshLinkCalendars;
let formatLinkDialogError: typeof import("@/lib/planning/calendar/links").formatLinkDialogError;
let LINK_TRUNCATED_NOTICE: typeof import("@/lib/planning/calendar/links").LINK_TRUNCATED_NOTICE;
let restoreDb: () => void;
let restoreInvoke: () => void;
let previousWindow: PropertyDescriptor | undefined;
let updatedCount = 0;

function applyReplace(calendarId: number, events: ExternalEventData[]) {
  sqlite.query("DELETE FROM external_events WHERE calendar_id = ?").run(calendarId);
  for (const e of events) {
    sqlite
      .query(
        `INSERT INTO external_events (id, calendar_id, title, start_at, end_at, all_day, location, description, url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.id, calendarId, e.title, e.start_at, e.end_at, e.all_day ? 1 : 0, e.location, e.description, e.url);
  }
  sqlite
    .query("UPDATE external_calendars SET synced_at = datetime('now'), last_error = NULL WHERE id = ?")
    .run(calendarId);
}

beforeAll(async () => {
  previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: {
      dispatchEvent: (ev: Event) => {
        if (ev.type === "oculus:calendar-updated") updatedCount++;
        return true;
      },
    },
    configurable: true,
    writable: true,
  });

  const connection = await import("@/lib/db/connection");
  const dbSpy = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) =>
      sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  restoreDb = () => dbSpy.mockRestore();

  const invokeSpy = spyOn(tauriCore, "invoke").mockImplementation(async (cmd, args) => {
    const rec = args as Record<string, unknown> | undefined;
    invokeLog.push({ cmd, args: rec });
    if (cmd === "external_events_replace") {
      applyReplace(rec!.calendarId as number, rec!.events as ExternalEventData[]);
      return undefined;
    }
    return invokeHandler(cmd, rec);
  });
  restoreInvoke = () => invokeSpy.mockRestore();

  ({
    addCalendarLink,
    changeCalendarLinkAddress,
    refreshLinkCalendars,
    formatLinkDialogError,
    LINK_TRUNCATED_NOTICE,
  } = await import("@/lib/planning/calendar/links"));
});

beforeEach(() => {
  sqlite.exec("DELETE FROM external_events; DELETE FROM external_calendars");
  invokeLog.length = 0;
  updatedCount = 0;
});

afterAll(() => {
  restoreDb();
  restoreInvoke();
  sqlite.close();
  if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

const calRows = () => sqlite.query("SELECT * FROM external_calendars ORDER BY id").all() as Record<string, unknown>[];
const evRows = () => sqlite.query("SELECT * FROM external_events ORDER BY id").all() as Record<string, unknown>[];

describe("calendar links", () => {
  test("addCalendarLink probes once, fills blank name from X-WR-CALNAME, saves secret and events", async () => {
    invokeHandler = (cmd) => {
      if (cmd === "calendar_link_probe") {
        return {
          cal_name: "Semester Timetable",
          truncated: false,
          events: [
            {
              key: "abc1234567890def",
              title: "Lecture 1",
              start_at: "2026-10-14T00:00:00Z",
              end_at: "2026-10-14T01:00:00Z",
              all_day: false,
              location: "B101",
              description: null,
              url: null,
            },
          ],
        };
      }
      if (cmd === "calendar_link_set_url") return undefined;
      throw new Error(`unexpected ${cmd}`);
    };

    const id = await addCalendarLink({
      url: "webcal://timetable.example/secret/cal.ics",
      name: "   ",
      color: "indigo",
    });

    expect(calRows()).toHaveLength(1);
    expect(calRows()[0].name).toBe("Semester Timetable");
    expect(calRows()[0].color).toBe("indigo");
    expect(calRows()[0].role).toBe("import");
    expect(calRows()[0].last_error).toBeNull();
    expect(evRows()).toHaveLength(1);
    expect(evRows()[0].id).toBe(`ext_${id}_abc1234567890def`);
    expect(invokeLog.map((x) => x.cmd)).toEqual([
      "calendar_link_probe",
      "calendar_link_set_url",
      "external_events_replace",
    ]);
    expect(updatedCount).toBe(1);
  });

  test("addCalendarLink creates no row when probing fails", async () => {
    invokeHandler = (cmd) => {
      if (cmd === "calendar_link_probe") throw "the server answered HTTP 404";
      throw new Error(`unexpected ${cmd}`);
    };

    await expect(
      addCalendarLink({
        url: "https://example.com/missing.ics",
        name: "Broken",
        color: "amber",
      }),
    ).rejects.toBe("the server answered HTTP 404");

    expect(calRows()).toHaveLength(0);
    expect(evRows()).toHaveLength(0);
    expect(invokeLog.map((x) => x.cmd)).toEqual(["calendar_link_probe"]);
  });

  test("addCalendarLink rolls back the database row if saving the secret fails", async () => {
    invokeHandler = (cmd) => {
      if (cmd === "calendar_link_probe") return { cal_name: "Test", truncated: false, events: [] };
      if (cmd === "calendar_link_set_url") throw "keychain refused";
      if (cmd === "calendar_link_delete_url") return undefined;
      throw new Error(`unexpected ${cmd}`);
    };

    await expect(
      addCalendarLink({
        url: "https://example.com/a.ics",
        name: "Test",
        color: "green",
      }),
    ).rejects.toBe("keychain refused");

    expect(calRows()).toHaveLength(0);
  });

  test("changeCalendarLinkAddress probes before overwriting and keeps old data on failure", async () => {
    sqlite.exec(`INSERT INTO external_calendars (id, source, name, color, role, synced_at) VALUES (5, 'link', 'Shifts', 'amber', 'import', '2026-10-14 08:00:00')`);
    sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES ('ext_5_old', 5, 'Old shift', '2026-10-14T01:00:00Z')`);

    invokeHandler = (cmd) => {
      if (cmd === "calendar_link_probe") throw "calendar link: address must use https:// or webcal://";
      throw new Error(`unexpected ${cmd}`);
    };

    await expect(changeCalendarLinkAddress(5, "http://insecure.example/a.ics")).rejects.toContain("https://");
    expect(evRows().map((r) => r.id)).toEqual(["ext_5_old"]);
    expect(invokeLog.map((x) => x.cmd)).toEqual(["calendar_link_probe"]);

    invokeLog.length = 0;
    invokeHandler = (cmd) => {
      if (cmd === "calendar_link_probe") {
        return {
          cal_name: null,
          truncated: true,
          events: [
            {
              key: "new1",
              title: "New shift",
              start_at: "2026-10-15T01:00:00Z",
              end_at: null,
              all_day: false,
              location: null,
              description: null,
              url: null,
            },
          ],
        };
      }
      if (cmd === "calendar_link_set_url") return undefined;
      throw new Error(`unexpected ${cmd}`);
    };

    await changeCalendarLinkAddress(5, "https://roster.example/new.ics");
    expect(evRows().map((r) => r.id)).toEqual(["ext_5_new1"]);
    expect(calRows()[0].last_error).toBe(LINK_TRUNCATED_NOTICE);
    expect(updatedCount).toBe(1);
  });

  test("refreshLinkCalendars updates good links and records errors without dropping old events", async () => {
    sqlite.exec(`INSERT INTO external_calendars (id, source, name, color, role, synced_at) VALUES
      (1, 'link', 'Timetable', 'indigo', 'import', '2026-10-14 08:00:00'),
      (2, 'link', 'Shifts', 'amber', 'import', '2026-10-14 08:00:00'),
      (3, 'mac', 'Personal', 'green', 'import', '2026-10-14 08:00:00')`);
    sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES
      ('ext_1_old', 1, 'Old lec', '2026-10-14T01:00:00Z'),
      ('ext_2_keep', 2, 'Kept shift', '2026-10-14T02:00:00Z')`);

    invokeHandler = (cmd, args) => {
      if (cmd === "calendar_link_fetch") {
        if (args?.calendarId === 1) {
          return {
            truncated: false,
            events: [
              {
                id: "ext_1_fresh",
                title: "Fresh lec",
                start_at: "2026-10-15T01:00:00Z",
                end_at: null,
                all_day: false,
                location: null,
                description: null,
                url: null,
              },
            ],
          };
        }
        throw "calendar.link.2: timed out after 30 s";
      }
      throw new Error(`unexpected ${cmd}`);
    };

    const failures = await refreshLinkCalendars();
    expect(failures).toEqual(["Shifts: calendar.link.2: timed out after 30 s"]);
    expect(evRows().map((r) => r.id)).toEqual(["ext_1_fresh", "ext_2_keep"]);
    expect(calRows()[0].last_error).toBeNull();
    expect(calRows()[1].last_error).toBe("calendar.link.2: timed out after 30 s");
    expect(updatedCount).toBe(1);
  });

  test("a link switched off is skipped by a refresh and drawn nowhere, and keeps its events", async () => {
    sqlite.exec(`INSERT INTO external_calendars (id, source, name, color, role) VALUES
      (1, 'link', 'Timetable', 'indigo', 'import'),
      (2, 'link', 'Paused', 'slate', 'off')`);
    sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES
      ('ext_1_a', 1, 'Lecture', '2026-10-14T01:00:00Z'),
      ('ext_2_a', 2, 'Shift', '2026-10-14T02:00:00Z')`);
    invokeHandler = (cmd) => {
      if (cmd === "calendar_link_fetch") return { truncated: false, events: [] };
      throw new Error(`unexpected ${cmd}`);
    };
    await refreshLinkCalendars();
    expect(invokeLog.filter((c) => c.cmd === "calendar_link_fetch").map((c) => c.args?.calendarId)).toEqual([1]);
    expect(evRows().map((r) => r.id)).toEqual(["ext_2_a"]);
    const { getImportedEvents } = await import("@/lib/db");
    expect((await getImportedEvents()).map((e) => e.id)).toEqual([]);
  });

  test("formatLinkDialogError uses the inline copy prefix", () => {
    expect(formatLinkDialogError(new Error("the server answered HTTP 404"))).toBe(
      "Oculus couldn't read that calendar: the server answered HTTP 404",
    );
  });
});
