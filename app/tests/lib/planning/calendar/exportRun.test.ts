import { describe, expect, test } from "bun:test";
import type { DbCalendarExport, DbExternalCalendar, DbLocalEvent, LocalEventInput } from "@/lib/db";
import { fromLocalRow, type CalEvent, type MacCalendarStatus } from "@/lib/planning/calendar";
import type { MacExportBatch, MacExportEvent } from "@/lib/planning/calendar/export/bridge";
import { exportTimes } from "@/lib/planning/calendar/export/desired";
import { NOTES_PAUSED_MESSAGE } from "@/lib/planning/calendar/export/pull";
import {
  EXPORT_DENIED_MESSAGE,
  EXPORT_RECREATED_MESSAGE,
  runExport,
  type ExportIo,
} from "@/lib/planning/calendar/export/run";

const NOW = Date.parse("2026-10-14T00:00:00Z");

/** An in-memory Oculus: one export row, its mappings, local notes, one class,
 *  and a Calendar holding the export calendar and the student's own. */
function world(opts: { status?: MacCalendarStatus; layers?: string[] } = {}) {
  const row: DbExternalCalendar = {
    id: 1,
    source: "mac",
    external_id: "cal-oculus",
    name: "Oculus",
    account: "iCloud",
    color: "indigo",
    role: "export",
    agent_visible: 0,
    export_layers: JSON.stringify(opts.layers ?? ["class", "due", "note", "task"]),
    synced_at: null,
    last_error: null,
    created_at: "2026-10-01 00:00:00",
    event_count: 0,
  };
  let nextNote = 1;
  let nextItem = 1;
  let tick = 0;
  const notes = new Map<number, DbLocalEvent>();
  const mappings = new Map<string, DbCalendarExport>();
  const calendars = new Map<string, Map<string, MacExportEvent>>([
    ["cal-oculus", new Map()],
    ["cal-personal", new Map()],
  ]);
  const log: string[] = [];
  /** The calendar `findCalendar` answers with: Oculus's under a new identifier. */
  const found: { identifier: string | null } = { identifier: null };
  const stamp = () => `2026-10-10 00:00:${String(tick++).padStart(2, "0")}`;
  const classEvent: CalEvent = {
    id: "evt_1", kind: "class", subjectId: 7, subjectCode: "MULT20015", title: "Tutorial",
    start: new Date("2026-10-15T03:15:00Z"), end: new Date("2026-10-15T04:15:00Z"), allDay: false,
    location: "Room 1", url: null, description: null, lectureId: null, localId: null, localSource: null,
    taskId: null, projectId: null, projectName: null, calendarId: null, calendarName: null, calendarColor: null,
  };
  const writeNote = (id: number, input: LocalEventInput, prev?: DbLocalEvent): DbLocalEvent => ({
    id, subject_id: input.subjectId, subject_code: prev?.subject_code ?? null, kind: input.kind,
    title: input.title, start_at: input.startAt, end_at: input.endAt, all_day: input.allDay ? 1 : 0,
    notes: input.notes, source: prev?.source ?? input.source ?? "manual",
    created_at: prev?.created_at ?? stamp(), updated_at: stamp(),
  });
  const toRemote = (cal: string, itemId: string, e: MacExportBatch["creates"][number]): MacExportEvent => ({
    calendarIdentifier: cal, itemId, externalId: `uid-${itemId}`, title: e.title, startAt: e.startAt,
    endAt: e.endAt, allDay: e.allDay, location: e.location, description: e.description, url: e.url,
    lastModifiedAt: `2026-10-10T00:00:${String(tick++).padStart(2, "0")}Z`,
  });

  const io: ExportIo = {
    status: async () => opts.status ?? "full",
    createCalendar: async () => {
      log.push("createCalendar");
      calendars.set("cal-new", new Map());
      return { identifier: "cal-new", title: "Oculus", sourceTitle: "iCloud", sourceType: "caldav", account: "iCloud", color: null, allowsContentModifications: true };
    },
    findCalendar: async () => {
      log.push("findCalendar");
      const id = found.identifier;
      return id && calendars.has(id)
        ? { identifier: id, title: "Oculus", sourceTitle: "iCloud", sourceType: "caldav", account: "iCloud", color: null, allowsContentModifications: true }
        : null;
    },
    read: async (id) => {
      log.push(`read ${id}`);
      const cal = calendars.get(id);
      return cal ? { calendarExists: true, events: [...cal.values()] } : { calendarExists: false, events: [] };
    },
    apply: async (id, batch) => {
      log.push(`apply ${id}`);
      const cal = calendars.get(id)!;
      const saved = [];
      for (const c of batch.creates) {
        const r = toRemote(id, `item-${nextItem++}`, c);
        cal.set(r.itemId, r);
        saved.push({ oculusId: c.oculusId, itemId: r.itemId, externalId: r.externalId, lastModifiedAt: r.lastModifiedAt });
      }
      for (const u of batch.updates) {
        const old = cal.get(u.target.itemId)!;
        const r = { ...toRemote(id, old.itemId, u.event), externalId: old.externalId };
        if (u.event.preserveRemoteExtras) Object.assign(r, { location: old.location, url: old.url });
        cal.set(r.itemId, r);
        saved.push({ oculusId: u.event.oculusId, itemId: r.itemId, externalId: r.externalId, lastModifiedAt: r.lastModifiedAt });
      }
      for (const d of batch.deletes) cal.delete(d.target.itemId);
      return { saved, deleted: batch.deletes.map((d) => d.oculusId) };
    },
    listCalendars: async () => [row],
    updateCalendar: async (_, patch) => {
      if (patch.externalId !== undefined) row.external_id = patch.externalId;
    },
    deleteCalendar: async (id) => {
      log.push(`deleteCalendar ${id}`);
    },
    markSynced: async (_, message) => {
      row.last_error = message;
      row.synced_at = "now";
    },
    setError: async (_, message) => {
      row.last_error = message;
    },
    listMappings: async () => [...mappings.values()],
    writeMappings: async (_, rows, ids) => {
      rows.forEach((m) => mappings.set(m.oculus_id, m));
      ids.forEach((id) => mappings.delete(id));
    },
    clearMappings: async () => mappings.clear(),
    localEvents: async () => [...notes.values()],
    createNote: async (input) => {
      log.push("createNote");
      const id = nextNote++;
      notes.set(id, writeNote(id, input));
      return id;
    },
    updateNote: async (id, input, seen) => {
      if (notes.get(id)?.updated_at !== seen.updated_at) return false;
      log.push(`updateNote ${id}`);
      notes.set(id, writeNote(id, input, notes.get(id)));
      return true;
    },
    deleteNote: async (id, seen) => {
      if (notes.get(id)?.updated_at !== seen.updated_at) return false;
      log.push(`deleteNote ${id}`);
      notes.delete(id);
      return true;
    },
    loadCalendar: async () => [classEvent, ...[...notes.values()].map((n) => fromLocalRow(n)!)],
    changed: () => {},
    exclusive: (step) => step(),
  };
  const addNote = (title: string, startAt: string) => {
    const id = nextNote++;
    notes.set(id, writeNote(id, { subjectId: null, kind: "note", title, startAt, endAt: null, allDay: false, notes: null }));
    return id;
  };
  const remoteOf = (oculusId: string) => {
    const m = mappings.get(oculusId)!;
    return calendars.get(row.external_id!)!.get(m.external_id.split("\t")[0])!;
  };
  const run = () => runExport(io, NOW);
  /** An edit made in Oculus, as the note's editor writes it. */
  const editNote = (id: number, title: string) => {
    const prev = notes.get(id)!;
    notes.set(id, writeNote(id, { subjectId: prev.subject_id, kind: prev.kind, title, startAt: prev.start_at, endAt: prev.end_at, allDay: !!prev.all_day, notes: prev.notes }, prev));
  };
  return { row, notes, mappings, calendars, log, io, found, classEvent, addNote, editNote, remoteOf, run };
}

describe("an export run", () => {
  test("pushes classes and notes into the Oculus calendar and nowhere else", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const titles = [...w.calendars.get("cal-oculus")!.values()].map((e) => e.title).sort();
    expect(titles).toEqual(["MULT20015 · Tutorial", "Revise"]);
    expect(w.calendars.get("cal-personal")!.size).toBe(0);
    expect(w.log.filter((l) => l.startsWith("apply"))).toEqual(["apply cal-oculus"]);
    expect(w.mappings.size).toBe(2);
    expect(w.row.last_error).toBeNull();
  });

  test("a second run with nothing changed writes nothing", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-oculus"]);
  });

  test("a note edited in Calendar comes back, and the round trip settles", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const r = w.remoteOf(`local_${id}`);
    const moved = exportTimes(new Date("2026-10-17T02:00:00Z"), null, false);
    w.calendars.get("cal-oculus")!.set(r.itemId, { ...r, title: "Revise ch. 4", ...moved, lastModifiedAt: "2026-10-12T00:00:00Z" });
    await w.run();
    expect(w.notes.get(id)).toMatchObject({ title: "Revise ch. 4", start_at: "2026-10-17T02:00:00Z", end_at: null });
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-oculus"]);
  });

  test("an event added in the Oculus calendar becomes a note, and isn't pushed back as a copy", async () => {
    const w = world();
    await w.run();
    const t = exportTimes(new Date("2026-10-18T09:00:00Z"), new Date("2026-10-18T10:00:00Z"), false);
    w.calendars.get("cal-oculus")!.set("item-mine", {
      calendarIdentifier: "cal-oculus", itemId: "item-mine", externalId: "uid-mine", title: "Shift", ...t,
      allDay: false, location: null, description: null, url: null, lastModifiedAt: "2026-10-12T00:00:00Z",
    });
    await w.run();
    expect([...w.notes.values()].map((n) => [n.title, n.source])).toEqual([["Shift", "calendar"]]);
    expect(w.calendars.get("cal-oculus")!.size).toBe(2);
  });

  test("an edit made in Oculus during the run outlives the Calendar edit it pulled", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const r = w.remoteOf(`local_${id}`);
    w.calendars.get("cal-oculus")!.set(r.itemId, { ...r, title: "Calendar's", lastModifiedAt: "2026-10-12T00:00:00Z" });
    const read = w.io.localEvents;
    w.io.localEvents = async () => {
      const seen = await read();
      w.editNote(id, "Oculus's");
      return seen.map((n) => ({ ...n }));
    };
    await w.run();
    expect(w.notes.get(id)!.title).toBe("Oculus's");
    expect(w.remoteOf(`local_${id}`).title).toBe("Oculus's");
  });

  test("a note edited in Oculus while Calendar deleted it is kept and sent again", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.calendars.get("cal-oculus")!.delete(w.remoteOf(`local_${id}`).itemId);
    const read = w.io.localEvents;
    w.io.localEvents = async () => {
      const seen = await read();
      w.editNote(id, "Revise ch. 5");
      return seen.map((n) => ({ ...n }));
    };
    await w.run();
    expect(w.notes.get(id)!.title).toBe("Revise ch. 5");
    expect(w.remoteOf(`local_${id}`).title).toBe("Revise ch. 5");
  });

  test("a note deleted in Calendar is deleted in Oculus", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.calendars.get("cal-oculus")!.delete(w.remoteOf(`local_${id}`).itemId);
    await w.run();
    expect(w.notes.has(id)).toBe(false);
    expect(w.mappings.has(`local_${id}`)).toBe(false);
  });

  test("a class edited in Calendar is overwritten", async () => {
    const w = world();
    await w.run();
    const r = w.remoteOf("evt_1");
    w.calendars.get("cal-oculus")!.set(r.itemId, { ...r, title: "Skip this" });
    await w.run();
    expect(w.remoteOf("evt_1").title).toBe("MULT20015 · Tutorial");
  });

  test("with notes not exported, nothing is pulled", async () => {
    const w = world({ layers: ["class"] });
    w.calendars.get("cal-oculus")!.set("item-mine", {
      calendarIdentifier: "cal-oculus", itemId: "item-mine", externalId: null, title: "Shift",
      startAt: "2026-10-18T09:00:00Z", endAt: "2026-10-18T10:00:00Z", allDay: false, location: null,
      description: null, url: null, lastModifiedAt: null,
    });
    await w.run();
    expect(w.notes.size).toBe(0);
  });
});

describe("a quit between the Calendar save and the mappings", () => {
  /** Fails the run's last mapping write once, as a quit there would. */
  const quitAfterSave = (w: ReturnType<typeof world>) => {
    const write = w.io.writeMappings;
    let calls = 0;
    w.io.writeMappings = async (id, rows, deletes) => {
      calls++;
      if (w.log.at(-1)?.startsWith("apply") && calls > 1 && rows.every((r) => r.external_id !== "")) {
        w.io.writeMappings = write;
        throw new Error("quit");
      }
      return write(id, rows, deletes);
    };
  };

  test("a note that left the window keeps living after its event was deleted", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const later = NOW + 60 * 86_400_000;
    quitAfterSave(w);
    await expect(runExport(w.io, later)).rejects.toThrow("quit");
    expect(w.mappings.has(`local_${id}`)).toBe(true);
    await runExport(w.io, later);
    expect(w.notes.has(id)).toBe(true);
    expect(w.mappings.has(`local_${id}`)).toBe(false);
  });

  test("a class saved without its mapping, then changed, is updated, not pulled as a note", async () => {
    const w = world();
    quitAfterSave(w);
    await expect(w.run()).rejects.toThrow("quit");
    expect(w.mappings.get("evt_1")?.external_id).toBe("");
    w.classEvent.title = "Tutorial (moved room)";
    await w.run();
    expect(w.notes.size).toBe(0);
    const events = [...w.calendars.get("cal-oculus")!.values()].map((e) => e.title);
    expect(events).toEqual(["MULT20015 · Tutorial (moved room)"]);
  });

  test("a failed Calendar write takes its planned mappings back", async () => {
    const w = world();
    w.io.apply = async () => {
      throw new Error("Couldn't save to Calendar");
    };
    await expect(w.run()).rejects.toThrow("Couldn't save to Calendar");
    expect(w.mappings.size).toBe(0);
  });
});

describe("run guards", () => {
  test("without full access nothing is read, written or deleted", async () => {
    for (const status of ["denied", "writeOnly", "notDetermined", "restricted"] as const) {
      const w = world({ status });
      const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
      w.mappings.set(`local_${id}`, { calendar_id: 1, oculus_id: `local_${id}`, external_id: "item-gone", fingerprint: "x", remote_modified_at: null });
      await w.run();
      expect(w.log).toEqual([]);
      expect(w.notes.has(id)).toBe(true);
      expect(w.row.last_error).toBe(EXPORT_DENIED_MESSAGE);
    }
  });

  test("a deleted Oculus calendar is made again and everything pushed, with no note deleted", async () => {
    const w = world();
    const a = w.addNote("A", "2026-10-16T01:00:00Z");
    const b = w.addNote("B", "2026-10-17T01:00:00Z");
    await w.run();
    w.calendars.delete("cal-oculus");
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-oculus", "findCalendar", "createCalendar", "apply cal-new"]);
    expect(w.row.external_id).toBe("cal-new");
    expect([...w.notes.keys()]).toEqual([a, b]);
    expect(w.calendars.get("cal-new")!.size).toBe(3);
    expect(w.mappings.size).toBe(3);
    expect(w.row.last_error).toBe(EXPORT_RECREATED_MESSAGE);
    await w.run();
    expect(w.row.last_error).toBeNull();
  });

  test("the Oculus calendar under a new identifier is adopted, not made twice", async () => {
    const w = world();
    const a = w.addNote("A", "2026-10-16T01:00:00Z");
    await w.run();
    const moved = new Map([...w.calendars.get("cal-oculus")!].map(([k, e]) => [k, { ...e, calendarIdentifier: "cal-moved" }]));
    w.calendars.delete("cal-oculus");
    w.calendars.set("cal-moved", moved);
    w.found.identifier = "cal-moved";
    const listedByImport = { ...w.row, id: 9, role: "off" as const, external_id: "cal-moved" };
    w.io.listCalendars = async () => [w.row, listedByImport];
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-oculus", "findCalendar", "deleteCalendar 9", "read cal-moved"]);
    expect(w.row.external_id).toBe("cal-moved");
    expect(w.calendars.get("cal-moved")!.size).toBe(2);
    expect([...w.notes.keys()]).toEqual([a]);
    expect(w.mappings.size).toBe(2);
    expect(w.row.last_error).toBeNull();
  });

  test("a run that finds its row turned off meanwhile doesn't make the calendar again", async () => {
    const w = world();
    await w.run();
    w.calendars.delete("cal-oculus");
    let listed = 0;
    w.io.listCalendars = async () => (listed++ === 0 ? [w.row] : []);
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-oculus"]);
    expect(w.calendars.has("cal-new")).toBe(false);
  });

  test("many notes vanishing pauses, and the next run that finds them clears it", async () => {
    const w = world();
    const ids = [w.addNote("A", "2026-10-16T01:00:00Z"), w.addNote("B", "2026-10-17T01:00:00Z"), w.addNote("C", "2026-10-18T01:00:00Z")];
    await w.run();
    const cal = w.calendars.get("cal-oculus")!;
    const hidden = ids.slice(0, 2).map((id) => w.remoteOf(`local_${id}`));
    for (const r of hidden) cal.delete(r.itemId);
    await w.run();
    expect(w.row.last_error).toBe(NOTES_PAUSED_MESSAGE);
    expect([...w.notes.keys()]).toEqual(ids);
    expect(cal.size).toBe(2);
    for (const r of hidden) cal.set(r.itemId, r);
    await w.run();
    expect(w.row.last_error).toBeNull();
    expect([...w.notes.keys()]).toEqual(ids);
  });

  test("a failed write records the error on the row and is raised", async () => {
    const w = world();
    w.io.apply = async () => {
      throw new Error("Couldn't save to Calendar");
    };
    await expect(w.run()).rejects.toThrow("Couldn't save to Calendar");
    expect(w.row.last_error).toContain("Couldn't save to Calendar");
    expect(w.mappings.size).toBe(0);
  });
});
