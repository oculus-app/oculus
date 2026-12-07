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
import { desiredEvents, parseExportLayers, type DesiredEvent } from "./desired";
import { adoptByFingerprint, mappingFor, ownEvents, withMappings } from "./match";
import { isTwoWayRow, NOTES_PAUSED_MESSAGE, planPull } from "./pull";
import { planPush } from "./push";

/** Everything a run reads and writes, so tests can run it on a fake. */
export interface ExportIo {
  status(): Promise<MacCalendarStatus>;
  createCalendar(): Promise<MacCalendarInfo>;
  /** Oculus's calendar under a new identifier (`mac_calendar_find_export`). */
  findCalendar(known: MacExportKnownRef[]): Promise<MacCalendarInfo | null>;
  read(calendarIdentifier: string, known: MacExportKnownRef[]): Promise<MacExportReadResult>;
  apply(calendarIdentifier: string, batch: MacExportBatch): Promise<MacExportApplyResult>;
  listCalendars(): Promise<DbExternalCalendar[]>;
  updateCalendar(id: number, patch: ExternalCalendarPatch): Promise<void>;
  deleteCalendar(id: number): Promise<void>;
  markSynced(id: number, message: string | null): Promise<void>;
  setError(id: number, message: string): Promise<void>;
  listMappings(calendarId: number): Promise<DbCalendarExport[]>;
  /** Upserts and deletes in one transaction (`writeCalendarExports`). */
  writeMappings(calendarId: number, rows: DbCalendarExport[], deletes: string[]): Promise<void>;
  clearMappings(calendarId: number): Promise<void>;
  localEvents(): Promise<DbLocalEvent[]>;
  createNote(input: LocalEventInput): Promise<number>;
  /** Compare-and-set against `seen`; false when the note changed meanwhile. */
  updateNote(id: number, input: LocalEventInput, seen: DbLocalEvent): Promise<boolean>;
  deleteNote(id: number, seen: DbLocalEvent): Promise<boolean>;
  loadCalendar(): Promise<CalEvent[]>;
  /** Tell the calendar its rows changed. */
  changed(): void;
  /** Runs `step` while nothing lists Mac calendars into rows (`exclusiveMacRows`). */
  exclusive<T>(step: () => Promise<T>): Promise<T>;
}

export const EXPORT_DENIED_MESSAGE = "Oculus can't write to your calendars";

/** The row's note after a run made the calendar again. */
export const EXPORT_RECREATED_MESSAGE = "Oculus made its calendar again: it was gone from Calendar";

export function findExportRow(calendars: readonly DbExternalCalendar[]): DbExternalCalendar | undefined {
  return calendars.find((c) => c.source === "mac" && c.role === "export");
}

/**
 * One export run: pull notes back from the Oculus calendar, then push the
 * chosen layers to it. Without full access nothing is read or written. When
 * the stored identifier finds no calendar, Oculus's own under a new
 * identifier is adopted; failing that (the student deleted it) one is made
 * again and everything pushed, and no note is deleted on its account.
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
  const known = () => mappings.map((m) => decodeRemoteIds(m.external_id));
  let remote = identifier ? await io.read(identifier, known()) : { calendarExists: false, events: [] };

  let recreated = false;
  if (!remote.calendarExists) {
    const claimed = await claimCalendar(io, row, known());
    if (!claimed) return;
    identifier = claimed.calendar.identifier;
    if (claimed.adopted) {
      remote = await io.read(identifier, known());
    } else {
      recreated = true;
      await io.clearMappings(row.id);
      mappings = [];
      remote = { calendarExists: true, events: [] };
    }
  }

  let paused = false;
  if (!recreated) {
    const owned = ownEvents(remote.events, identifier);
    const locals = await io.localEvents();
    const twoWay = new Set(locals.filter(isTwoWayRow).map((r) => `local_${r.id}`));
    const before = desiredEvents(await io.loadCalendar(), layers, nowMs);
    const adopted = adoptByFingerprint({
      calendarId: row.id,
      mappings,
      owned,
      desired: before,
      isTwoWay: (id) => twoWay.has(id),
    });
    await io.writeMappings(row.id, adopted, []);
    mappings = withMappings(mappings, adopted);

    if (layers.includes("note")) {
      const pull = planPull({
        calendarId: row.id,
        calendarIdentifier: identifier,
        mappings,
        remote: owned,
        localEvents: locals,
        desired: before,
      });
      paused = pull.paused;
      const writes: DbCalendarExport[] = [...pull.refreshes];
      // A note edited in Oculus since it was read keeps that edit: the pull
      // skips it, and the push sends the newer Oculus side.
      const gone: string[] = [];
      for (const u of pull.updates) {
        if (await io.updateNote(u.localId, u.input, u.seen)) writes.push(u.mapping);
      }
      for (const c of pull.creates) {
        const id = await io.createNote(c.input);
        writes.push({ ...c.mapping, oculus_id: `local_${id}` });
      }
      for (const d of pull.deletes) {
        if (await io.deleteNote(d.localId, d.seen)) gone.push(d.oculusId);
      }
      await io.writeMappings(row.id, writes, gone);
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
    const byId = new Map(desired.map((d) => [d.oculusId, d]));
    const applied = await applyJournaled(io, row.id, identifier, push.batch, mappings, byId);
    for (const s of applied.saved) {
      const d = byId.get(s.oculusId);
      if (d) writes.push(mappingFor(row.id, s.oculusId, s, d.fingerprint));
    }
  }
  await io.writeMappings(row.id, writes, push.dropped);
  await io.markSynced(row.id, paused ? NOTES_PAUSED_MESSAGE : recreated ? EXPORT_RECREATED_MESSAGE : null);
  io.changed();
}

/**
 * Applies a batch with each create planned in `calendar_exports` first (no
 * identifiers, the fingerprint it is written with): Calendar commits before
 * the mappings are saved, and after a quit in between the next run adopts the
 * event by that fingerprint instead of pulling a copy as a new note. A failed
 * batch wrote nothing, so the plans are taken back.
 */
async function applyJournaled(
  io: ExportIo,
  calendarId: number,
  identifier: string,
  batch: MacExportBatch,
  mappings: readonly DbCalendarExport[],
  byId: ReadonlyMap<string, DesiredEvent>,
): Promise<MacExportApplyResult> {
  const previous = new Map(mappings.map((m) => [m.oculus_id, m]));
  const planned = batch.creates.flatMap((c) => {
    const d = byId.get(c.oculusId);
    const unsaved = { itemId: "", externalId: null, lastModifiedAt: null };
    return d ? [mappingFor(calendarId, c.oculusId, unsaved, d.fingerprint)] : [];
  });
  await io.writeMappings(calendarId, planned, []);
  try {
    return await io.apply(identifier, batch);
  } catch (err) {
    const restore = planned.flatMap((p) => previous.get(p.oculus_id) ?? []);
    const unplanned = planned.filter((p) => !previous.has(p.oculus_id)).map((p) => p.oculus_id);
    await io.writeMappings(calendarId, restore, unplanned);
    throw err;
  }
}

/**
 * The calendar a run writes to when its identifier finds none: Oculus's own
 * under a new identifier, else a new one, saved on the row. Null when export
 * was turned off since the run read its row, so nothing is brought back.
 */
async function claimCalendar(
  io: ExportIo,
  row: DbExternalCalendar,
  known: MacExportKnownRef[],
): Promise<{ calendar: MacCalendarInfo; adopted: boolean } | null> {
  return io.exclusive(async () => {
    const rows = await io.listCalendars();
    if (findExportRow(rows)?.id !== row.id) return null;
    const found = await io.findCalendar(known);
    const calendar = found ?? (await io.createCalendar());
    // The import lists a calendar under a new identifier as an Off row.
    for (const r of rows) {
      if (r.source === "mac" && r.role !== "export" && r.external_id === calendar.identifier) {
        await io.deleteCalendar(r.id);
      }
    }
    await io.updateCalendar(row.id, { externalId: calendar.identifier, account: calendar.account.trim() || null });
    return { calendar, adopted: found != null };
  });
}
