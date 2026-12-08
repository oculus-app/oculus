import { afterAll, beforeAll, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type Database from "@tauri-apps/plugin-sql";
import * as core from "@tauri-apps/api/core";
import type { DbExternalCalendar } from "@/lib/db";

// Turning Oculus's calendars on and off over a seeded database, with
// Calendar's commands stood in. Runs after a toggle see no full access, so
// they write nothing and only the toggle's own writes are checked.

function migration(version: number): string {
  const rust = readFileSync(new URL("../../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const start = rust.indexOf('r#"', rust.indexOf(`version: ${version},`)) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}
const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE local_events (id INTEGER PRIMARY KEY)");
sqlite.exec(migration(78));
sqlite.exec(migration(79));

const previous = Object.getOwnPropertyDescriptors(globalThis);
const calls: { command: string; args?: Record<string, unknown> }[] = [];
/** What `mac_calendar_status` answers, in turn; then "denied". */
let statuses: string[] = [];
const failCreate = new Set<string>();
/** Runs while Calendar removes a calendar, in the middle of a turn-off. */
let onDelete: (() => void) | null = null;
const restores: (() => void)[] = [];
let exp: typeof import("@/lib/planning/calendar");
let list: () => Promise<DbExternalCalendar[]>;

beforeAll(async () => {
  Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel" }, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true, writable: true });
  const connection = await import("@/lib/db/connection");
  const db = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) => sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  const invoke = spyOn(core, "invoke").mockImplementation((async (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "mac_calendar_status") return statuses.shift() ?? "denied";
    if (command === "mac_calendar_create_export") {
      const slot = args!.slot as string;
      if (failCreate.has(slot)) throw new Error(`Couldn't create the ${slot} calendar`);
      return { identifier: `EK-${slot}`, title: "", sourceTitle: "iCloud", sourceType: "caldav", account: "iCloud", color: null, allowsContentModifications: true };
    }
    if (command === "mac_calendar_delete_export") {
      onDelete?.();
      return "removed";
    }
    throw new Error(`unexpected ${command}`);
  }) as typeof core.invoke);
  restores.push(() => db.mockRestore(), () => invoke.mockRestore());
  exp = await import("@/lib/planning/calendar");
  ({ listExternalCalendars: list } = await import("@/lib/db"));
});

beforeEach(() => {
  calls.length = 0;
  statuses = [];
  failCreate.clear();
  onDelete = null;
  sqlite.exec("DELETE FROM calendar_exports; DELETE FROM external_events; DELETE FROM external_calendars;");
});

afterAll(() => {
  for (const restore of restores) restore();
  sqlite.close();
  for (const key of ["navigator", "window"] as const) {
    const was = previous[key];
    if (was) Object.defineProperty(globalThis, key, was);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const rows = async () =>
  (await list()).map((c) => [c.export_slot, c.name, c.color, c.external_id, JSON.parse(c.export_layers ?? "null")]);
const made = () => calls.filter((c) => c.command === "mac_calendar_create_export").map((c) => c.args!.slot);

/** Three rows as `enableMacExport()` leaves them, each with a mapping. */
function seedThree() {
  sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, color, role, export_layers, export_slot) VALUES
    (1, 'mac', 'EK-own', 'Oculus', 'indigo', 'export', '["note","task"]', 'own'),
    (2, 'mac', 'EK-classes', 'Oculus Classes', 'teal', 'export', '["class"]', 'classes'),
    (3, 'mac', 'EK-deadlines', 'Oculus Deadlines', 'rose', 'export', '["due"]', 'deadlines');
    INSERT INTO calendar_exports (calendar_id, oculus_id, external_id, fingerprint) VALUES
    (1, 'local_1', 'item-1', 'f'), (2, 'evt_1', 'item-2', 'f'), (3, 'asg_1', 'item-3', 'f');`);
}

describe("turning Oculus's calendars on", () => {
  test("with none yet, makes all three in their titles and colours, each with its default layers", async () => {
    statuses = ["full"];
    await exp.enableMacExport();
    expect(made()).toEqual(["own", "classes", "deadlines"]);
    expect(await rows()).toEqual([
      ["own", "Oculus", "indigo", "EK-own", ["note", "task"]],
      ["classes", "Oculus Classes", "teal", "EK-classes", ["class"]],
      ["deadlines", "Oculus Deadlines", "rose", "EK-deadlines", ["due"]],
    ]);
    calls.length = 0;
    await exp.enableMacExport();
    expect(made()).toEqual([]);
  });

  test("one that can't be made leaves the others made and raises its error", async () => {
    statuses = ["full"];
    failCreate.add("classes");
    await expect(exp.enableMacExport()).rejects.toThrow("Couldn't create the classes calendar");
    expect((await rows()).map((r) => r[0])).toEqual(["own", "deadlines"]);
  });

  test("one slot turned on again makes only that one", async () => {
    seedThree();
    sqlite.exec("DELETE FROM external_calendars WHERE id = 2");
    statuses = ["full"];
    await exp.enableMacExport("classes");
    expect(made()).toEqual(["classes"]);
    expect((await rows()).map((r) => r[0]).sort()).toEqual(["classes", "deadlines", "own"]);
  });

  test("a slot made from layers Oculus still holds takes them off Oculus in the same step", async () => {
    seedThree();
    sqlite.exec(`UPDATE external_calendars SET export_layers = '["class","lecture","note","task"]' WHERE id = 1`);
    sqlite.exec("DELETE FROM external_calendars WHERE id = 2");
    statuses = ["full"];
    await exp.enableMacExport("classes");
    const layers = async (slot: string) => JSON.parse((await list()).find((c) => c.export_slot === slot)!.export_layers!);
    expect(await layers("classes")).toEqual(["class", "lecture"]);
    expect(await layers("own")).toEqual(["note", "task"]);
  });

  test("without full access nothing is made", async () => {
    await expect(exp.enableMacExport()).rejects.toThrow();
    expect(made()).toEqual([]);
    expect(await rows()).toEqual([]);
  });
});

describe("turning one calendar off", () => {
  test("deletes only that calendar, its row and its mappings", async () => {
    seedThree();
    statuses = ["full"];
    const classes = (await list()).find((c) => c.export_slot === "classes")!;
    expect(await exp.disableMacExport(classes)).toBe("removed");
    const deleted = calls.filter((c) => c.command === "mac_calendar_delete_export").map((c) => c.args);
    expect(deleted).toEqual([{ calendarIdentifier: "EK-classes", known: [{ itemId: "item-2", externalId: "item-2" }] }]);
    expect((await rows()).map((r) => r[0])).toEqual(["own", "deadlines"]);
    expect(sqlite.query("SELECT calendar_id, oculus_id FROM calendar_exports ORDER BY calendar_id").all()).toEqual([
      { calendar_id: 1, oculus_id: "local_1" },
      { calendar_id: 3, oculus_id: "asg_1" },
    ]);
  });

  test("Oculus Classes off also takes classes off an Oculus row that still holds them, so no run makes it again", async () => {
    seedThree();
    sqlite.exec(`UPDATE external_calendars SET export_layers = '["class","due","note","task"]' WHERE id = 1`);
    statuses = ["full"];
    const classes = (await list()).find((c) => c.export_slot === "classes")!;
    await exp.disableMacExport(classes);
    const own = (await list()).find((c) => c.export_slot === "own")!;
    expect(JSON.parse(own.export_layers!)).toEqual(["due", "note", "task"]);
  });

  test("a note's edit whose debounce ends during a turn-off still goes out once it is done", async () => {
    seedThree();
    statuses = ["full", "full"];
    const classes = (await list()).find((c) => c.export_slot === "classes")!;
    jest.useFakeTimers();
    try {
      exp.scheduleMacExport();
      onDelete = () => {
        jest.advanceTimersByTime(exp.EXPORT_DEBOUNCE_MS);
        calls.push({ command: "debounce ended" });
      };
      await exp.disableMacExport(classes);
    } finally {
      jest.useRealTimers();
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls.map((c) => (c.command === "mac_calendar_export_read" ? `read ${c.args!.calendarIdentifier}` : c.command))).toEqual([
      "mac_calendar_status",
      "mac_calendar_delete_export",
      "debounce ended",
      "mac_calendar_status",
      "read EK-deadlines",
      "read EK-own",
    ]);
  });

  test("Oculus off leaves Oculus Classes and Oculus Deadlines running", async () => {
    seedThree();
    statuses = ["full"];
    const own = (await list()).find((c) => c.export_slot === "own")!;
    await exp.disableMacExport(own);
    calls.length = 0;
    statuses = ["full"];
    await exp.syncMacExport().catch(() => {});
    expect((await rows()).map((r) => r[0])).toEqual(["classes", "deadlines"]);
    // Each read fails here (no stand-in), and each row still gets its turn.
    const read = calls.filter((c) => c.command === "mac_calendar_export_read").map((c) => c.args!.calendarIdentifier);
    expect(read).toEqual(["EK-classes", "EK-deadlines"]);
  });
});

describe("the export's activity, which notice-driven syncs back off on", () => {
  test("moves on a failed run and a calendar made, and not on a run with nothing to do", async () => {
    const start = exp.macExportActivity();
    await exp.syncMacExport();
    expect(exp.macExportActivity()).toBe(start);
    seedThree();
    statuses = ["full"];
    await expect(exp.syncMacExport()).rejects.toThrow("unexpected mac_calendar_export_read");
    expect(exp.macExportActivity()).toBe(start + 1);
    sqlite.exec("DELETE FROM external_calendars WHERE id = 2");
    statuses = ["full"];
    await exp.enableMacExport("classes").catch(() => {});
    expect(exp.macExportActivity()).toBeGreaterThan(start + 1);
  });
});

describe("changing a calendar's layers", () => {
  test("stores only its slot's layers, and Oculus keeps a layer the split hasn't moved yet", async () => {
    seedThree();
    sqlite.exec(`UPDATE external_calendars SET export_layers = '["class","note","task"]' WHERE id = 1`);
    sqlite.exec("DELETE FROM external_calendars WHERE id = 2");
    const own = (await list()).find((c) => c.export_slot === "own")!;
    await exp.setMacExportLayers(own, ["note", "due", "lecture"]);
    const classesLess = (await list()).find((c) => c.export_slot === "own")!;
    expect(JSON.parse(classesLess.export_layers!)).toEqual(["note", "class"]);
    const deadlines = (await list()).find((c) => c.export_slot === "deadlines")!;
    await exp.setMacExportLayers(deadlines, ["class", "note"]);
    expect((await list()).find((c) => c.export_slot === "deadlines")!.export_layers).toBe("[]");
  });

  test("waits for a step that holds the Mac rows, so a layer cut meanwhile is not written back", async () => {
    seedThree();
    sqlite.exec(`UPDATE external_calendars SET export_layers = '["class","note","task"]' WHERE id = 1`);
    const own = (await list()).find((c) => c.export_slot === "own")!;
    let release = () => {};
    const held = exp.exclusiveMacRows(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      sqlite.exec(`UPDATE external_calendars SET export_layers = '["note","task"]' WHERE id = 1`);
    });
    const changing = exp.setMacExportLayers(own, ["note"]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.parse((await list()).find((c) => c.id === 1)!.export_layers!)).toEqual(["class", "note", "task"]);
    release();
    await held;
    await changing;
    expect(JSON.parse((await list()).find((c) => c.id === 1)!.export_layers!)).toEqual(["note"]);
  });
});
