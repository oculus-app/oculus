import type { DbCalendarExport, DbExternalCalendar, DbLocalEvent, ExternalCalendarPatch, LocalEventInput } from "@/lib/db";
import type { CalEvent } from "../model";
import type { MacCalendarInfo, MacCalendarStatus } from "../macCalendar";
import {
  decodeRemoteIds,
  type MacExportApplyResult,
  type MacExportBatch,
  type MacExportKnownRef,
  type MacExportReadResult,
} from "./bridge";
import { desiredEvents, parseExportLayers } from "./desired";
import { adoptByFingerprint, mappingFor, ownEvents, withMappings } from "./match";
import { isTwoWayRow, NOTES_PAUSED_MESSAGE, planPull } from "./pull";
import { planPush } from "./push";

/** Everything a run reads and writes, so tests can run it on a fake. */
export interface ExportIo {
  status(): Promise<MacCalendarStatus>;
  createCalendar(): Promise<MacCalendarInfo>;
  read(calendarIdentifier: string, known: MacExportKnownRef[]): Promise<MacExportReadResult>;
  apply(calendarIdentifier: string, batch: MacExportBatch): Promise<MacExportApplyResult>;
  listCalendars(): Promise<DbExternalCalendar[]>;
  updateCalendar(id: number, patch: ExternalCalendarPatch): Promise<void>;
  markSynced(id: number, message: string | null): Promise<void>;
  setError(id: number, message: string): Promise<void>;
  listMappings(calendarId: number): Promise<DbCalendarExport[]>;
  upsertMappings(rows: DbCalendarExport[]): Promise<void>;
  deleteMappings(calendarId: number, oculusIds: string[]): Promise<void>;
  clearMappings(calendarId: number): Promise<void>;
  localEvents(): Promise<DbLocalEvent[]>;
  createNote(input: LocalEventInput): Promise<number>;
  updateNote(id: number, input: LocalEventInput): Promise<void>;
  deleteNote(id: number): Promise<void>;
  loadCalendar(): Promise<CalEvent[]>;
  /** Tell the calendar its rows changed. */
  changed(): void;
  /** Runs `step` while nothing lists Mac calendars into rows (`exclusiveMacRows`). */
  exclusive<T>(step: () => Promise<T>): Promise<T>;
}

export const EXPORT_DENIED_MESSAGE = "Oculus can't write to your calendars";

export function findExportRow(calendars: readonly DbExternalCalendar[]): DbExternalCalendar | undefined {
  return calendars.find((c) => c.source === "mac" && c.role === "export");
}

/**
 * One export run: pull notes back from the Oculus calendar, then push the
 * chosen layers to it. Without full access nothing is read or written. A
 * calendar the student deleted is made again and everything pushed, and no
 * note is deleted on its account.
 */
export async function runExport(io: ExportIo, nowMs = Date.now()): Promise<void> {
  const row = findExportRow(await io.listCalendars());
  if (!row) return;
  if ((await io.status()) !== "full") {
    await io.setError(row.id, EXPORT_DENIED_MESSAGE);
    io.changed();
    return;
  }
  try {
    await sync(io, row, nowMs);
  } catch (err) {
    await io.setError(row.id, String(err));
    io.changed();
    throw err;
  }
}

async function sync(io: ExportIo, row: DbExternalCalendar, nowMs: number): Promise<void> {
  const layers = parseExportLayers(row.export_layers);
  let identifier = row.external_id ?? "";
  let mappings = await io.listMappings(row.id);
  let remote = identifier
    ? await io.read(identifier, mappings.map((m) => decodeRemoteIds(m.external_id)))
    : { calendarExists: false, events: [] };

  let paused = false;
  if (!remote.calendarExists) {
    const made = await io.exclusive(async () => {
      // Turned off since this run read its row: a new calendar would bring it back.
      if (findExportRow(await io.listCalendars())?.id !== row.id) return null;
      const made = await io.createCalendar();
      await io.updateCalendar(row.id, { externalId: made.identifier, account: made.account.trim() || null });
      return made;
    });
    if (!made) return;
    identifier = made.identifier;
    await io.clearMappings(row.id);
    mappings = [];
    remote = { calendarExists: true, events: [] };
  } else {
    const owned = ownEvents(remote.events, identifier);
    const locals = await io.localEvents();
    const twoWay = new Set(locals.filter(isTwoWayRow).map((r) => `local_${r.id}`));
    const adopted = adoptByFingerprint({
      calendarId: row.id,
      mappings,
      owned,
      desired: desiredEvents(await io.loadCalendar(), layers, nowMs),
      isTwoWay: (id) => twoWay.has(id),
    });
    await io.upsertMappings(adopted);
    mappings = withMappings(mappings, adopted);

    if (layers.includes("note")) {
      const pull = planPull({ calendarId: row.id, calendarIdentifier: identifier, mappings, remote: owned, localEvents: locals });
      paused = pull.paused;
      const writes: DbCalendarExport[] = [...pull.refreshes];
      for (const u of pull.updates) {
        await io.updateNote(u.localId, u.input);
        writes.push(u.mapping);
      }
      for (const c of pull.creates) {
        const id = await io.createNote(c.input);
        writes.push({ ...c.mapping, oculus_id: `local_${id}` });
      }
      for (const d of pull.deletes) await io.deleteNote(d.localId);
      const gone = pull.deletes.map((d) => d.oculusId);
      await io.upsertMappings(writes);
      await io.deleteMappings(row.id, gone);
      mappings = withMappings(mappings, writes, gone);
      if (pull.updates.length + pull.creates.length + pull.deletes.length > 0) io.changed();
    }
  }

  const desired = desiredEvents(await io.loadCalendar(), layers, nowMs);
  const push = planPush({
    calendarId: row.id,
    calendarIdentifier: identifier,
    desired,
    mappings,
    remote: remote.events,
    notesPaused: paused,
  });
  const { creates, updates, deletes } = push.batch;
  const writes: DbCalendarExport[] = [...push.refreshes];
  if (creates.length + updates.length + deletes.length > 0) {
    const applied = await io.apply(identifier, push.batch);
    const byId = new Map(desired.map((d) => [d.oculusId, d]));
    for (const s of applied.saved) {
      const d = byId.get(s.oculusId);
      if (d) writes.push(mappingFor(row.id, s.oculusId, s, d.fingerprint));
    }
  }
  await io.upsertMappings(writes);
  await io.deleteMappings(row.id, push.dropped);
  await io.markSynced(row.id, paused ? NOTES_PAUSED_MESSAGE : null);
  io.changed();
}
