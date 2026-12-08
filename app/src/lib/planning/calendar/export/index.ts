import { invoke } from "@tauri-apps/api/core";
import {
  clearCalendarExports,
  createLocalEvent,
  deleteExternalCalendar,
  deleteLocalEventIfUnchanged,
  getLocalEvents,
  insertExternalCalendar,
  listCalendarExports,
  listExternalCalendars,
  markExternalCalendarSynced,
  setExternalCalendarError,
  updateExternalCalendar,
  updateLocalEventIfUnchanged,
  writeCalendarExports,
  type DbExternalCalendar,
} from "@/lib/db";
import { loadCalendar } from "../load";
import {
  exclusiveMacRows,
  isMacOS,
  MAC_DENIED_MESSAGE,
  type MacCalendarInfo,
  type MacCalendarStatus,
} from "../macCalendar";
import { CALENDAR_UPDATED_EVENT } from "../model";
import { storedExportLayers } from "./desired";
import { runQueue } from "./queue";
import { runExport, type ExportIo } from "./run";
import {
  EXPORT_SLOTS,
  exportRows,
  SLOT_DEFAULT_LAYERS,
  SLOT_LAYERS,
  slotOfLayer,
  slotRow,
  type ExportLayer,
  type ExportSlot,
} from "./slots";
import { makeSlotCalendar } from "./split";

export { parseExportLayers } from "./desired";
export {
  EXPORT_SLOTS,
  SLOT_COLOR,
  SLOT_LAYERS,
  SLOT_TITLE,
  slotRow,
  type ExportLayer,
  type ExportSlot,
} from "./slots";
export { NOTES_PAUSED_MESSAGE } from "./pull";
export { EXPORT_DENIED_MESSAGE } from "./run";

/** A pulled note is written without raising `LOCAL_EVENT_WRITTEN_EVENT`, or
 *  each pull would schedule another run. */
const quiet = { skipExportDebounce: true };

const status = () => invoke<MacCalendarStatus>("mac_calendar_status");

const io: ExportIo = {
  status,
  createCalendar: (slot) => invoke<MacCalendarInfo>("mac_calendar_create_export", { slot }),
  findCalendar: (slot, known) => invoke<MacCalendarInfo | null>("mac_calendar_find_export", { slot, known }),
  read: (calendarIdentifier, known) => invoke("mac_calendar_export_read", { calendarIdentifier, known }),
  apply: (calendarIdentifier, batch) => invoke("mac_calendar_export_apply", { calendarIdentifier, batch }),
  listCalendars: listExternalCalendars,
  insertCalendar: insertExternalCalendar,
  updateCalendar: updateExternalCalendar,
  deleteCalendar: deleteExternalCalendar,
  markSynced: markExternalCalendarSynced,
  setError: setExternalCalendarError,
  listMappings: listCalendarExports,
  writeMappings: writeCalendarExports,
  clearMappings: clearCalendarExports,
  localEvents: getLocalEvents,
  createNote: (input) => createLocalEvent(input, quiet),
  updateNote: (id, input, seen) => updateLocalEventIfUnchanged(id, input, seen, quiet),
  deleteNote: (id, seen) => deleteLocalEventIfUnchanged(id, seen, quiet),
  loadCalendar,
  changed: () => window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT)),
  exclusive: exclusiveMacRows,
};

const queue = runQueue(() => runExport(io));

/** Runs the export once (`runQueue`: one at a time, none while turning off). */
export async function syncMacExport(): Promise<void> {
  if (!isMacOS()) return;
  return queue.sync();
}

export const EXPORT_DEBOUNCE_MS = 2000;
let timer: ReturnType<typeof setTimeout> | null = null;

/** A run 2 s after the last note write in the app. */
export function scheduleMacExport(): void {
  if (!isMacOS()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    syncMacExport().catch((e) => console.error("calendar export failed", e));
  }, EXPORT_DEBOUNCE_MS);
}

export function cancelScheduledMacExport(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}

/** Cuts `slot`'s layers from the Oculus row's stored ones, so a layer from
 *  before the split never brings back a calendar that is off or sends twice.
 *  Run it under `exclusiveMacRows`. */
async function cutFromOwn(rows: readonly DbExternalCalendar[], slot: ExportSlot): Promise<void> {
  const own = slotRow(rows, "own");
  if (!own || slot === "own") return;
  const stored = storedExportLayers(own.export_layers, "own");
  const kept = stored.filter((l) => slotOfLayer(l) !== slot);
  if (kept.length !== stored.length) await updateExternalCalendar(own.id, { exportLayers: kept });
}

/**
 * Turns export on: with no slot and no Oculus calendar yet, makes all three;
 * with a slot, makes that one if it is off. Each calendar and its row are made
 * together; one that can't be made leaves the others made and its error is
 * raised after they run. A slot whose layers an Oculus row from before the
 * split still holds starts with those layers, which leave Oculus in the same
 * step, as the split does.
 */
export async function enableMacExport(slot?: ExportSlot): Promise<void> {
  const listed = await listExternalCalendars();
  const wanted = slot ? [slot] : exportRows(listed).length === 0 ? EXPORT_SLOTS : [];
  if (wanted.every((s) => slotRow(listed, s))) return;
  if ((await status()) !== "full") throw new Error(MAC_DENIED_MESSAGE);
  const failure = await exclusiveMacRows(async () => {
    const rows = await listExternalCalendars();
    const own = slotRow(rows, "own");
    const legacy = own ? storedExportLayers(own.export_layers, "own") : [];
    let first: { error: unknown } | null = null;
    for (const s of wanted) {
      if (slotRow(rows, s)) continue;
      const held = s === "own" ? [] : legacy.filter((l) => slotOfLayer(l) === s);
      try {
        await makeSlotCalendar(io, s, held.length > 0 ? held : SLOT_DEFAULT_LAYERS[s]);
      } catch (error) {
        first ??= { error };
        continue;
      }
      await cutFromOwn(await listExternalCalendars(), s);
    }
    return first;
  });
  io.changed();
  try {
    await syncMacExport();
  } finally {
    if (failure) throw failure.error;
  }
}

/** Turns one calendar off: deletes its row and its mappings, then the
 *  calendar Oculus made; nothing in Oculus and no other calendar changes. The
 *  row goes first and no run starts meanwhile, so none can make the calendar
 *  again; Oculus Classes or Oculus Deadlines also leaves the Oculus row's
 *  layers from before the split. Says whether the calendar left Calendar,
 *  which needs full access. */
export async function disableMacExport(calendar: DbExternalCalendar): Promise<boolean> {
  cancelScheduledMacExport();
  return queue.whilePaused(async () => {
    await exclusiveMacRows(async () => {
      await deleteExternalCalendar(calendar.id);
      if (calendar.export_slot) await cutFromOwn(await listExternalCalendars(), calendar.export_slot);
    });
    io.changed();
    if (!calendar.external_id || (await status()) !== "full") return false;
    try {
      return await invoke<boolean>("mac_calendar_delete_export", { calendarIdentifier: calendar.external_id });
    } catch (err) {
      console.error(`deleting ${calendar.name} failed`, err);
      return false;
    }
  });
}

/** Changes which of its slot's layers a calendar sends, then runs. An Oculus
 *  row keeps any layer from before the split, which the run still moves; the
 *  read and the write share one `exclusiveMacRows` step, so neither the split
 *  nor a turn-off can cut a layer in between that this write puts back. */
export async function setMacExportLayers(calendar: DbExternalCalendar, layers: ExportLayer[]): Promise<void> {
  const slot = calendar.export_slot;
  if (!slot) return;
  await exclusiveMacRows(async () => {
    const current = (await listExternalCalendars()).find((c) => c.id === calendar.id);
    if (!current) return;
    const chosen = layers.filter((l) => SLOT_LAYERS[slot].includes(l));
    const pending = storedExportLayers(current.export_layers, slot).filter((l) => !SLOT_LAYERS[slot].includes(l));
    await updateExternalCalendar(calendar.id, { exportLayers: [...chosen, ...pending] });
  });
  await syncMacExport();
}
