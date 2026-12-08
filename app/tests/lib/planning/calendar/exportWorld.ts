import type { DbCalendarExport, DbExternalCalendar, DbLocalEvent, ExportSlot, LocalEventInput } from "@/lib/db";
import { fromLocalRow, type CalEvent, type MacCalendarInfo, type MacCalendarStatus } from "@/lib/planning/calendar";
import type { MacExportBatch, MacExportEvent } from "@/lib/planning/calendar/export/bridge";
import { runExport, type ExportIo } from "@/lib/planning/calendar/export/run";
import { SLOT_TITLE } from "@/lib/planning/calendar/export/slots";

export const NOW = Date.parse("2026-10-14T00:00:00Z");

export interface RowSpec {
  slot: ExportSlot;
  layers: string[];
}

/** The three calendars as a fresh install makes them. */
export const THREE: RowSpec[] = [
  { slot: "own", layers: ["note", "task"] },
  { slot: "classes", layers: ["class"] },
  { slot: "deadlines", layers: ["due"] },
];

const IDENTIFIER: Record<ExportSlot, string> = { own: "cal-oculus", classes: "cal-classes", deadlines: "cal-deadlines" };

function calEvent(over: Partial<CalEvent> & Pick<CalEvent, "id" | "kind" | "title" | "start">): CalEvent {
  return {
    subjectId: 7, subjectCode: "MULT20015", end: null, allDay: false, location: null, url: null, description: null,
    lectureId: null, localId: null, localSource: null, taskId: null, projectId: null, projectName: null,
    calendarId: null, calendarName: null, calendarColor: null, ...over,
  };
}

/**
 * An in-memory Oculus for `runExport`: export rows (`rows`, one per slot),
 * their mappings, local notes, a class, a deadline and a recording, and a
 * Calendar holding each row's calendar and the student's own. `log` records
 * every Calendar call and row change in order.
 */
export function world(opts: { status?: MacCalendarStatus; rows?: RowSpec[] } = {}) {
  let nextRow = 1;
  let nextNote = 1;
  let nextItem = 1;
  let tick = 0;
  const rows: DbExternalCalendar[] = [];
  const row0 = (spec: RowSpec): DbExternalCalendar => ({
    id: nextRow++, source: "mac", external_id: IDENTIFIER[spec.slot], name: SLOT_TITLE[spec.slot], account: "iCloud",
    color: "indigo", role: "export", agent_visible: 0, export_layers: JSON.stringify(spec.layers),
    export_slot: spec.slot, synced_at: null, last_error: null, created_at: "2026-10-01 00:00:00", event_count: 0,
  });
  for (const spec of opts.rows ?? THREE) rows.push(row0(spec));
  const notes = new Map<number, DbLocalEvent>();
  const mappings = new Map<number, Map<string, DbCalendarExport>>();
  const calendars = new Map<string, Map<string, MacExportEvent>>([["cal-personal", new Map()]]);
  for (const r of rows) calendars.set(r.external_id!, new Map());
  const log: string[] = [];
  /** What `findCalendar` answers per slot: its calendar under a new identifier. */
  const found: Partial<Record<ExportSlot, string>> = {};
  /** Slots whose calendar can't be made. */
  const failCreate = new Set<ExportSlot>();
  const stamp = () => `2026-10-10 00:00:${String(tick++).padStart(2, "0")}`;
  const events = {
    cls: calEvent({ id: "evt_1", kind: "class", title: "Tutorial", start: new Date("2026-10-15T03:15:00Z"), end: new Date("2026-10-15T04:15:00Z"), location: "Room 1" }),
    due: calEvent({ id: "asg_1", kind: "due", title: "Problem set 4", start: new Date("2026-10-16T12:59:00Z"), url: "https://canvas.example/a/1" }),
    lecture: calEvent({ id: "lecture_1", kind: "lecture", title: "Lecture 12", start: new Date("2026-10-13T01:00:00Z"), end: new Date("2026-10-13T02:00:00Z"), lectureId: 1 }),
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
  const info = (identifier: string, slot: ExportSlot): MacCalendarInfo => ({
    identifier, title: SLOT_TITLE[slot], sourceTitle: "iCloud", sourceType: "caldav", account: "iCloud", color: null,
    allowsContentModifications: true,
  });
  const mapsOf = (calendarId: number) => {
    if (!mappings.has(calendarId)) mappings.set(calendarId, new Map());
    return mappings.get(calendarId)!;
  };
  const byId = (id: number) => rows.find((r) => r.id === id);

  const io: ExportIo = {
    status: async () => opts.status ?? "full",
    createCalendar: async (slot) => {
      log.push(`create ${slot}`);
      if (failCreate.has(slot)) throw new Error(`Couldn't create the ${SLOT_TITLE[slot]} calendar`);
      const id = `cal-new-${slot}`;
      calendars.set(id, new Map());
      return info(id, slot);
    },
    findCalendar: async (slot) => {
      log.push(`find ${slot}`);
      const id = found[slot];
      return id && calendars.has(id) ? info(id, slot) : null;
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
    listCalendars: async () => rows.map((r) => ({ ...r })),
    insertCalendar: async (input) => {
      log.push(`insert ${input.exportSlot}`);
      if (rows.some((r) => r.export_slot != null && r.export_slot === input.exportSlot)) throw new Error("UNIQUE constraint failed");
      const r = { ...row0({ slot: input.exportSlot!, layers: input.exportLayers ?? [] }), external_id: input.externalId ?? null, color: input.color };
      rows.push(r);
      return r.id;
    },
    updateCalendar: async (id, patch) => {
      const r = byId(id);
      if (!r) return;
      if (patch.externalId !== undefined) r.external_id = patch.externalId;
      if (patch.exportLayers !== undefined) {
        log.push(`layers ${r.export_slot} ${JSON.stringify(patch.exportLayers)}`);
        r.export_layers = patch.exportLayers ? JSON.stringify(patch.exportLayers) : null;
      }
    },
    deleteCalendar: async (id) => {
      log.push(`deleteCalendar ${id}`);
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) rows.splice(i, 1);
      mappings.delete(id);
    },
    markSynced: async (id, message) => {
      const r = byId(id);
      if (r) Object.assign(r, { last_error: message, synced_at: "now" });
    },
    setError: async (id, message) => {
      const r = byId(id);
      if (r) r.last_error = message;
    },
    listMappings: async (id) => [...mapsOf(id).values()],
    writeMappings: async (id, list, ids) => {
      const m = mapsOf(id);
      list.forEach((x) => m.set(x.oculus_id, x));
      ids.forEach((x) => m.delete(x));
    },
    clearMappings: async (id) => mapsOf(id).clear(),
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
    loadCalendar: async () => [events.cls, events.due, events.lecture, ...[...notes.values()].map((n) => fromLocalRow(n)!)],
    changed: () => {},
    exclusive: (step) => step(),
    removeCalendar: async (id, known) => {
      log.push(`remove ${id}`);
      const cal = calendars.get(id);
      if (!cal) return "gone";
      // `plan_turn_off`: each known ref picks its event by item id, then UID.
      const ours = new Set(known.flatMap((k) => {
        const hit = [...cal.values()].find((e) => k.itemId && e.itemId === k.itemId)
          ?? [...cal.values()].find((e) => k.externalId && e.externalId === k.externalId);
        return hit ? [hit.itemId] : [];
      }));
      if ([...cal.keys()].every((item) => ours.has(item))) {
        calendars.delete(id);
        return "removed";
      }
      for (const item of ours) cal.delete(item);
      return "kept";
    },
  };

  const row = (slot: ExportSlot) => rows.find((r) => r.export_slot === slot);
  const addNote = (title: string, startAt: string) => {
    const id = nextNote++;
    notes.set(id, writeNote(id, { subjectId: null, kind: "note", title, startAt, endAt: null, allDay: false, notes: null }));
    return id;
  };
  /** A slot's mappings, by Oculus id. */
  const maps = (slot: ExportSlot) => mapsOf(row(slot)!.id);
  const cal = (slot: ExportSlot) => calendars.get(row(slot)!.external_id!)!;
  const titles = (identifier: string) => [...(calendars.get(identifier)?.values() ?? [])].map((e) => e.title).sort();
  const remoteOf = (slot: ExportSlot, oculusId: string) => cal(slot).get(maps(slot).get(oculusId)!.external_id.split("\t")[0])!;
  /** An edit made in Oculus, as the note's editor writes it. */
  const editNote = (id: number, title: string) => {
    const prev = notes.get(id)!;
    notes.set(id, writeNote(id, { subjectId: prev.subject_id, kind: prev.kind, title, startAt: prev.start_at, endAt: prev.end_at, allDay: !!prev.all_day, notes: prev.notes }, prev));
  };
  /** Every note and every mapping of a note, to compare before and after. */
  const noteState = () => ({
    notes: [...notes.values()].map((n) => ({ ...n })),
    mappings: [...mappings].flatMap(([id, m]) => [...m.values()].filter((x) => x.oculus_id.startsWith("local_")).map((x) => ({ ...x, calendar_id: id }))),
  });
  /** An event the student added straight into a calendar. */
  const putEvent = (identifier: string, e: Omit<MacExportEvent, "calendarIdentifier" | "itemId" | "externalId" | "lastModifiedAt"> & { itemId: string }) =>
    calendars.get(identifier)!.set(e.itemId, { calendarIdentifier: identifier, externalId: `uid-${e.itemId}`, lastModifiedAt: "2026-10-12T00:00:00Z", ...e });
  const run = (nowMs = NOW) => runExport(io, nowMs);
  return { rows, row, notes, mappings, maps, calendars, cal, titles, log, io, found, failCreate, events, addNote, editNote, remoteOf, noteState, putEvent, run };
}

export type World = ReturnType<typeof world>;
