import type {
  DbCalendarExport,
  DbExternalCalendar,
  DbLocalEvent,
  ExternalCalendarPatch,
  LocalEventInput,
  NewExternalCalendar,
} from "@/lib/db";
import type { CalEvent } from "../model";
import type { MacCalendarInfo, MacCalendarStatus } from "../macCalendar";
import {
  decodeRemoteIds,
  type MacExportApplyResult,
  type MacExportBatch,
  type MacExportKnownRef,
  type MacExportReadResult,
  type MacExportTurnOff,
} from "./bridge";
import { desiredEvents, oneWayFingerprints, type DesiredEvent } from "./desired";
import { adoptByFingerprint, mappingFor, ownEvents, withMappings } from "./match";
import { isTwoWayRow, NOTES_PAUSED_MESSAGE, planPull } from "./pull";
import { planPush } from "./push";
import { effectiveLayers, hasLegacyLayers, splitLegacyLayers } from "./split";
import { exportRows, type ExportLayer, type ExportSlot } from "./slots";
import { trackWrites } from "./tracked";

/** Everything a run reads and writes, so tests can run it on a fake. */
export interface ExportIo {
  status(): Promise<MacCalendarStatus>;
  createCalendar(slot: ExportSlot): Promise<MacCalendarInfo>;
  /** The slot's calendar under a new identifier (`mac_calendar_find_export`). */
  findCalendar(slot: ExportSlot, known: MacExportKnownRef[]): Promise<MacCalendarInfo | null>;
  read(calendarIdentifier: string, known: MacExportKnownRef[]): Promise<MacExportReadResult>;
  apply(calendarIdentifier: string, batch: MacExportBatch): Promise<MacExportApplyResult>;
  listCalendars(): Promise<DbExternalCalendar[]>;
  insertCalendar(input: NewExternalCalendar): Promise<number>;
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
  /** Removes a turned-off calendar, or only `known` when it holds an event
   *  Oculus did not write (`mac_calendar_delete_export`). */
  removeCalendar(calendarIdentifier: string, known: MacExportKnownRef[]): Promise<MacExportTurnOff>;
}

export const EXPORT_DENIED_MESSAGE = "Oculus can't write to your calendars";

/** A row's note after a run made its calendar again. */
export const EXPORT_RECREATED_MESSAGE = "Oculus made its calendar again: it was gone from Calendar";

/**
 * One export run over every Oculus calendar: Oculus Classes and Oculus
 * Deadlines first, then Oculus, which pulls notes back before it pushes. Each
 * row syncs on its own (its mappings, its identifier, its EventKit commit); a
 * row that fails records its error and the rest still run, and the first
 * error is raised at the end. Without full access nothing is read or
 * written. An Oculus row from before the split is split first.
 */
export async function runExport(io: ExportIo, nowMs = Date.now()): Promise<void> {
  let rows = exportRows(await io.listCalendars());
  if (rows.length === 0) return;
  if ((await io.status()) !== "full") {
    for (const row of rows) await io.setError(row.id, EXPORT_DENIED_MESSAGE);
    io.changed();
    return;
  }
  let splitFailure: { error: unknown } | null = null;
  if (rows.some(hasLegacyLayers)) {
    try {
      splitFailure = await splitLegacyLayers(io);
    } catch (error) {
      splitFailure = { error };
    }
    rows = exportRows(await io.listCalendars());
  }

  let failure: { error: unknown } | null = null;
  const failed = new Set<number>();
  for (const row of rows) {
    try {
      await sync(io, row, effectiveLayers(row, rows), nowMs);
    } catch (error) {
      failure ??= { error };
      failed.add(row.id);
      await io.setError(row.id, String(error));
      io.changed();
    }
  }
  // A calendar the split couldn't make: its layers still go to Oculus,
  // whose row says why.
  const own = rows.find((r) => r.export_slot === "own");
  if (splitFailure && own && !failed.has(own.id)) {
    await io.setError(own.id, String(splitFailure.error));
    io.changed();
  }
  const first = splitFailure ?? failure;
  if (first) throw first.error;
}

/**
 * A row's last sync before it is turned off: adopts lost copies of its own
 * events and, on Oculus, pulls what was added or changed in Calendar into
 * notes with mappings, so every event Oculus has a note or item for is known.
 * It makes or adopts no calendar and pushes nothing.
 */
export async function finalSync(io: ExportIo, row: DbExternalCalendar, nowMs = Date.now()): Promise<void> {
  const rows = exportRows(await io.listCalendars());
  await sync(io, row, effectiveLayers(row, rows), nowMs, true);
}

async function sync(
  untracked: ExportIo,
  row: DbExternalCalendar,
  layers: readonly ExportLayer[],
  nowMs: number,
  final = false,
): Promise<void> {
  const io = trackWrites(untracked);
  let identifier = row.external_id ?? "";
  let mappings = await io.listMappings(row.id);
  const known = () => mappings.map((m) => decodeRemoteIds(m.external_id));
  let remote = identifier ? await io.read(identifier, known()) : { calendarExists: false, events: [] };

  let recreated = false;
  if (!remote.calendarExists) {
    if (final) return;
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
    const calendar = await io.loadCalendar();
    const before = desiredEvents(calendar, layers, nowMs);
    const adopted = adoptByFingerprint({
      calendarId: row.id,
      mappings,
      owned,
      desired: before,
      isTwoWay: (id) => twoWay.has(id),
    });
    await io.writeMappings(row.id, adopted, []);
    mappings = withMappings(mappings, adopted);

    // Only Oculus pulls; a one-way calendar's unmatched events stay there.
    if (row.export_slot === "own" && layers.includes("note")) {
      const pull = planPull({
        calendarId: row.id,
        calendarIdentifier: identifier,
        mappings,
        remote: owned,
        localEvents: locals,
        desired: before,
        oneWay: oneWayFingerprints(calendar, nowMs),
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
  if (final) return;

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
  const note = paused ? NOTES_PAUSED_MESSAGE : recreated ? EXPORT_RECREATED_MESSAGE : null;
  await io.markSynced(row.id, note);
  // Quiet when nothing changed: Calendar's notice of the last commit starts
  // a run that finds nothing, and it must not reload every open calendar.
  if (io.wrote || row.last_error !== note) io.changed();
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
 * The calendar a run writes to when its identifier finds none: the slot's own
 * under a new identifier (never one another export row holds), else a new one,
 * saved on the row. Null when the row was turned off since the run read it, so
 * nothing is brought back.
 */
async function claimCalendar(
  io: ExportIo,
  row: DbExternalCalendar,
  known: MacExportKnownRef[],
): Promise<{ calendar: MacCalendarInfo; adopted: boolean } | null> {
  const slot = row.export_slot!;
  return io.exclusive(async () => {
    const rows = await io.listCalendars();
    if (!rows.some((r) => r.id === row.id && r.role === "export")) return null;
    const held = new Set(rows.filter((r) => r.role === "export" && r.id !== row.id).map((r) => r.external_id));
    const candidate = await io.findCalendar(slot, known);
    const found = candidate && !held.has(candidate.identifier) ? candidate : null;
    const calendar = found ?? (await io.createCalendar(slot));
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
