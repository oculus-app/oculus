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
import type { MacExportTurnOff } from "./bridge";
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
import { cutFromOwn, makeSlotCalendar } from "./split";
import { turnOffRow, type ExportTurnOff } from "./turnOff";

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
export type { ExportTurnOff } from "./turnOff";

/** A pulled note is written without raising `LOCAL_EVENT_WRITTEN_EVENT`, or
 *  each pull would schedule another run. */
const quiet = { skipExportDebounce: true };

const status = () => invoke<MacCalendarStatus>("mac_calendar_status");

/** Calendar writes and failed runs since launch (`macExportActivity`). */
let activity = 0;
const stir = <T>(work: Promise<T>): Promise<T> => {
  activity++;
  return work;
};

const io: ExportIo = {
  status,
  createCalendar: (slot) => stir(invoke<MacCalendarInfo>("mac_calendar_create_export", { slot })),
  findCalendar: (slot, known) => invoke<MacCalendarInfo | null>("mac_calendar_find_export", { slot, known }),
  read: (calendarIdentifier, known) => invoke("mac_calendar_export_read", { calendarIdentifier, known }),
  apply: (calendarIdentifier, batch) => stir(invoke("mac_calendar_export_apply", { calendarIdentifier, batch })),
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
  removeCalendar: (calendarIdentifier, known) =>
    invoke<MacExportTurnOff>("mac_calendar_delete_export", { calendarIdentifier, known }),
};

const queue = runQueue(() => runExport(io));

/** Runs the export once (`runQueue`: one at a time, none while turning off). */
export async function syncMacExport(): Promise<void> {
  if (!isMacOS()) return;
  return queue.sync().catch((error) => {
    activity++;
    throw error;
  });
}

/** How many times the export has written to Calendar (a batch applied, a
 *  calendar made) or failed since launch. A notice-driven run that moves it
 *  may have set off the next notice itself (`startAutoSync` backs off). */
export function macExportActivity(): number {
  return activity;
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
      await cutFromOwn(io, s);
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

/** Turns one calendar off (`turnOffRow`) and resolves with what left
 *  Calendar; nothing else in Oculus and no other calendar changes. It waits
 *  out a run in flight and starts none until it is done; a run asked for
 *  meanwhile (a note's debounce, which keeps going) starts right after. */
export async function disableMacExport(calendar: DbExternalCalendar): Promise<ExportTurnOff> {
  return queue.whilePaused(() => turnOffRow(io, calendar.id));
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
