import { invoke } from "@tauri-apps/api/core";
import {
  clearCalendarExports,
  createLocalEvent,
  deleteCalendarExports,
  deleteExternalCalendar,
  deleteLocalEvent,
  getLocalEvents,
  insertExternalCalendar,
  listCalendarExports,
  listExternalCalendars,
  markExternalCalendarSynced,
  setExternalCalendarError,
  updateExternalCalendar,
  updateLocalEvent,
  upsertCalendarExport,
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
import { DEFAULT_EXPORT_LAYERS, type ExportLayer } from "./desired";
import { runQueue } from "./queue";
import { findExportRow, runExport, type ExportIo } from "./run";

export { parseExportLayers, type ExportLayer } from "./desired";
export { NOTES_PAUSED_MESSAGE } from "./pull";
export { EXPORT_DENIED_MESSAGE } from "./run";

/** A pulled note is written without raising `LOCAL_EVENT_WRITTEN_EVENT`, or
 *  each pull would schedule another run. */
const quiet = { skipExportDebounce: true };

const status = () => invoke<MacCalendarStatus>("mac_calendar_status");

const io: ExportIo = {
  status,
  createCalendar: () => invoke<MacCalendarInfo>("mac_calendar_create_export"),
  findCalendar: (known) => invoke<MacCalendarInfo | null>("mac_calendar_find_export", { known }),
  read: (calendarIdentifier, known) => invoke("mac_calendar_export_read", { calendarIdentifier, known }),
  apply: (calendarIdentifier, batch) => invoke("mac_calendar_export_apply", { calendarIdentifier, batch }),
  listCalendars: listExternalCalendars,
  updateCalendar: updateExternalCalendar,
  deleteCalendar: deleteExternalCalendar,
  markSynced: markExternalCalendarSynced,
  setError: setExternalCalendarError,
  listMappings: listCalendarExports,
  upsertMappings: async (rows) => {
    for (const row of rows) await upsertCalendarExport(row);
  },
  deleteMappings: deleteCalendarExports,
  clearMappings: clearCalendarExports,
  localEvents: getLocalEvents,
  createNote: (input) => createLocalEvent(input, quiet),
  updateNote: (id, input) => updateLocalEvent(id, input, quiet),
  deleteNote: (id) => deleteLocalEvent(id, quiet),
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

/** Turns export on: makes the Oculus calendar, adds its row and pushes. */
export async function enableMacExport(): Promise<void> {
  if (findExportRow(await listExternalCalendars())) return;
  if ((await status()) !== "full") throw new Error(MAC_DENIED_MESSAGE);
  await exclusiveMacRows(async () => {
    const made = await io.createCalendar();
    await insertExternalCalendar({
      source: "mac",
      externalId: made.identifier,
      name: made.title.trim() || "Oculus",
      account: made.account.trim() || null,
      color: "indigo",
      role: "export",
      agentVisible: false,
      exportLayers: [...DEFAULT_EXPORT_LAYERS],
    });
  });
  io.changed();
  await syncMacExport();
}

/** Turns export off: deletes the row and its mappings, then the calendar
 *  Oculus made; nothing in Oculus changes. The row goes first and no run
 *  starts meanwhile, so none can make the calendar again. Says whether the
 *  calendar left Calendar, which needs full access. */
export async function disableMacExport(calendar: DbExternalCalendar): Promise<boolean> {
  cancelScheduledMacExport();
  return queue.whilePaused(async () => {
    await deleteExternalCalendar(calendar.id);
    io.changed();
    if (!calendar.external_id || (await status()) !== "full") return false;
    try {
      return await invoke<boolean>("mac_calendar_delete_export", { calendarIdentifier: calendar.external_id });
    } catch (err) {
      console.error("deleting the Oculus calendar failed", err);
      return false;
    }
  });
}

/** Changes which layers go out, then runs. */
export async function setMacExportLayers(calendar: DbExternalCalendar, layers: ExportLayer[]): Promise<void> {
  await updateExternalCalendar(calendar.id, { exportLayers: layers });
  await syncMacExport();
}
