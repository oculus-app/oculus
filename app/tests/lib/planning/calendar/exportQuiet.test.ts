import { describe, expect, test } from "bun:test";
import type { DbCalendarExport, DbExternalCalendar } from "@/lib/db";
import type { CalEvent } from "@/lib/planning/calendar";
import type { MacExportEvent } from "@/lib/planning/calendar/export/bridge";
import { runExport, type ExportIo } from "@/lib/planning/calendar/export/run";

// The export's own commit raises Calendar's change notice, which starts
// another run. That run must commit nothing to Calendar, or the two would
// chase each other, and it must not reload every open calendar.

const NOW = Date.parse("2026-10-14T00:00:00Z");

function world() {
  const row: DbExternalCalendar = {
    id: 1, source: "mac", external_id: "cal-classes", name: "Oculus Classes", account: "iCloud", color: "teal",
    role: "export", agent_visible: 0, export_layers: JSON.stringify(["class"]), export_slot: "classes", synced_at: null,
    last_error: null, created_at: "2026-10-01 00:00:00", event_count: 0,
  };
  const tutorial: CalEvent = {
    id: "evt_1", kind: "class", subjectId: 7, subjectCode: "MULT20015", title: "Tutorial",
    start: new Date("2026-10-15T03:15:00Z"), end: new Date("2026-10-15T04:15:00Z"), allDay: false,
    location: "Room 1", url: null, description: null, lectureId: null, localId: null, localSource: null,
    taskId: null, projectId: null, projectName: null, calendarId: null, calendarName: null, calendarColor: null,
  };
  const remote = new Map<string, MacExportEvent>();
  const mappings = new Map<string, DbCalendarExport>();
  const log: string[] = [];
  let item = 0;
  const io: ExportIo = {
    status: async () => "full",
    createCalendar: async () => {
      log.push("createCalendar");
      throw new Error("not expected");
    },
    findCalendar: async () => null,
    read: async () => ({ calendarExists: true, events: [...remote.values()] }),
    apply: async (calendarIdentifier, batch) => {
      log.push("apply");
      const saved = [];
      for (const c of [...batch.creates, ...batch.updates.map((u) => u.event)]) {
        const itemId = batch.updates.find((u) => u.event === c)?.target.itemId ?? `item-${++item}`;
        remote.set(itemId, { ...c, calendarIdentifier, itemId, externalId: `uid-${itemId}`, lastModifiedAt: null });
        saved.push({ oculusId: c.oculusId, itemId, externalId: `uid-${itemId}`, lastModifiedAt: null });
      }
      for (const d of batch.deletes) remote.delete(d.target.itemId);
      return { saved, deleted: batch.deletes.map((d) => d.oculusId) };
    },
    listCalendars: async () => [{ ...row }],
    insertCalendar: async () => {
      log.push("insertCalendar");
      throw new Error("not expected");
    },
    updateCalendar: async () => {},
    deleteCalendar: async () => {},
    markSynced: async (_, message) => {
      row.last_error = message;
    },
    setError: async (_, message) => {
      row.last_error = message;
    },
    listMappings: async () => [...mappings.values()],
    writeMappings: async (_, rows, deletes) => {
      rows.forEach((m) => mappings.set(m.oculus_id, m));
      deletes.forEach((id) => mappings.delete(id));
    },
    clearMappings: async () => mappings.clear(),
    localEvents: async () => [],
    createNote: async () => 0,
    updateNote: async () => false,
    deleteNote: async () => false,
    loadCalendar: async () => [tutorial],
    changed: () => log.push("changed"),
    exclusive: (step) => step(),
    removeCalendar: async () => "removed",
  };
  return { row, remote, log, io, tutorial, run: () => runExport(io, NOW) };
}

describe("an export run that finds nothing to do", () => {
  test("makes no Calendar save, makes no calendar and raises no update", async () => {
    const w = world();
    await w.run();
    expect(w.log).toEqual(["apply", "changed"]);
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual([]);
  });

  test("still raises the update when it clears the row's error", async () => {
    const w = world();
    await w.run();
    w.row.last_error = "Couldn't save to Calendar";
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["changed"]);
    expect(w.row.last_error).toBeNull();
  });

  test("an edit made in Calendar is written back and raises the update", async () => {
    const w = world();
    await w.run();
    const [event] = w.remote.values();
    w.remote.set(event.itemId, { ...event, title: "Moved" });
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["apply", "changed"]);
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual([]);
  });
});
