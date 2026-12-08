import { invoke } from "@tauri-apps/api/core";
import {
  deleteExternalCalendar,
  insertExternalCalendar,
  listExternalCalendars,
  replaceExternalEvents,
  setExternalCalendarError,
  type DbExternalCalendar,
  type ExternalEventData,
  type NewExternalCalendar,
} from "@/lib/db";
import { nearestTagColor } from "./macColor";
import { CALENDAR_UPDATED_EVENT } from "./model";

/** Checked dynamically so tests can simulate macOS and Windows in one process. */
export function isMacOS(): boolean {
  return typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
}

/** System Settings deep link opened when Calendar access is denied. */
export const MAC_PRIVACY_CALENDARS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars";

export const MAC_DENIED_MESSAGE = "Oculus can't read your calendars";

/** Fired when `connectMacCalendar` or a status check observes a new EventKit status. */
export const MAC_CALENDAR_STATUS_EVENT = "oculus:mac-calendar-status";

/** Mirrors `MacCalendarStatus` in `app/src-tauri/src/sources/mac_calendar/mod.rs`. */
export type MacCalendarStatus =
  | "notDetermined"
  | "restricted"
  | "denied"
  | "writeOnly"
  | "full";

export type MacSourceType =
  | "local"
  | "exchange"
  | "caldav"
  | "mobileMe"
  | "subscribed"
  | "birthdays"
  | "other";

export interface MacCalendarInfo {
  identifier: string;
  title: string;
  sourceTitle: string;
  sourceType: MacSourceType;
  account: string;
  color: string | null;
  allowsContentModifications: boolean;
}

export interface MacCalendarEvent {
  calendarIdentifier: string;
  occurrenceKey: string;
  title: string;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
}

/** Mirrors `MacCalendarEvents`: `missing` lists asked-for calendars EventKit
 *  has no calendar for. */
export interface MacCalendarEvents {
  events: MacCalendarEvent[];
  missing: string[];
}

export interface MacCalendarSyncPlan {
  toAdd: NewExternalCalendar[];
  toRemove: DbExternalCalendar[];
  toImport: DbExternalCalendar[];
}

export function isMacAccessDenied(status: MacCalendarStatus | null): boolean {
  return status === "denied" || status === "restricted" || status === "writeOnly";
}

/**
 * Pure reconciliation between stored `mac` rows and the live EventKit list.
 * New calendars arrive as `off`; vanished ones are removed (unless the list
 * is empty); a calendar owned by a `role = 'export'` row (Oculus, Oculus
 * Classes, Oculus Deadlines) is never offered for import and never removed here.
 */
export function planMacCalendarSync(
  existing: readonly DbExternalCalendar[],
  remote: readonly MacCalendarInfo[],
): MacCalendarSyncPlan {
  const macRows = existing.filter((c) => c.source === "mac");
  const exportIds = new Set(
    macRows
      .filter((c) => c.role === "export" && c.external_id)
      .map((c) => c.external_id!),
  );
  const eligibleRemote = remote.filter((r) => !exportIds.has(r.identifier));
  const importableRows = macRows.filter((c) => c.role !== "export");

  const existingByExtId = new Map<string, DbExternalCalendar>();
  for (const row of importableRows) {
    if (row.external_id) existingByExtId.set(row.external_id, row);
  }
  const remoteIds = new Set(eligibleRemote.map((r) => r.identifier));

  const toAdd: NewExternalCalendar[] = [];
  for (const cal of eligibleRemote) {
    if (!existingByExtId.has(cal.identifier)) {
      toAdd.push({
        source: "mac",
        externalId: cal.identifier,
        name: cal.title.trim() || "Untitled",
        account: cal.account.trim() || null,
        color: nearestTagColor(cal.color),
        role: "off",
        agentVisible: false,
      });
    }
  }

  // An empty list is EventKit not ready or access lost, never "every calendar
  // was deleted": removing then would wipe the student's Import choices.
  const toRemove =
    remote.length === 0
      ? []
      : importableRows.filter((row) => !row.external_id || !remoteIds.has(row.external_id));
  const toImport = importableRows.filter(
    (row) => row.role === "import" && row.external_id != null && remoteIds.has(row.external_id),
  );

  return { toAdd, toRemove, toImport };
}

/** Converts EventKit occurrences for one calendar into `replaceExternalEvents` input. */
export function toExternalEvents(
  calendarId: number,
  events: readonly MacCalendarEvent[],
): ExternalEventData[] {
  return events.map((e) => ({
    id: `ext_${calendarId}_${e.occurrenceKey}`,
    title: e.title,
    start_at: e.startAt,
    end_at: e.endAt,
    all_day: e.allDay,
    location: e.location,
    description: e.description,
    url: e.url,
  }));
}

/** What one import writes: a row's events, or an error when Calendar no
 *  longer finds its calendar, so its cached events stay. */
export type MacImportOutcome =
  | { calendar: DbExternalCalendar; events: ExternalEventData[] }
  | { calendar: DbExternalCalendar; error: string };

export function planMacImport(
  targets: readonly DbExternalCalendar[],
  result: MacCalendarEvents,
): MacImportOutcome[] {
  const missing = new Set(result.missing);
  const byCalendar = new Map<string, MacCalendarEvent[]>();
  for (const ev of result.events) {
    const list = byCalendar.get(ev.calendarIdentifier);
    if (list) list.push(ev);
    else byCalendar.set(ev.calendarIdentifier, [ev]);
  }
  return targets.map((calendar) =>
    missing.has(calendar.external_id!)
      ? { calendar, error: `Calendar can't find "${calendar.name}"` }
      : { calendar, events: toExternalEvents(calendar.id, byCalendar.get(calendar.external_id!) ?? []) },
  );
}

function notifyUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT));
  }
}

function notifyStatus(status: MacCalendarStatus) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<MacCalendarStatus>(MAC_CALENDAR_STATUS_EVENT, { detail: status }));
  }
}

/** Checks macOS Calendar access status without prompting. Returns null off macOS
 *  or when running without the Tauri runtime. */
export async function getMacCalendarStatus(): Promise<MacCalendarStatus | null> {
  if (!isMacOS()) return null;
  try {
    return await invoke<MacCalendarStatus>("mac_calendar_status");
  } catch {
    return null;
  }
}

let macRowsTurn: Promise<unknown> = Promise.resolve();

/**
 * Runs `step` alone among the steps that list Mac calendars and write `mac`
 * rows from it, and the export's making and claiming of its calendars: a
 * listing between EventKit making an Oculus calendar and its identifier
 * reaching its export row would add it as an Off row with the same identifier.
 */
export function exclusiveMacRows<T>(step: () => Promise<T>): Promise<T> {
  const turn = macRowsTurn.then(step, step);
  macRowsTurn = turn.catch(() => {});
  return turn;
}

/** Asks macOS for full Calendar access (the prompt shows only while it is
 *  undetermined) and says what access Oculus has now. */
export async function requestMacCalendarAccess(): Promise<MacCalendarStatus> {
  const status = await invoke<MacCalendarStatus>("mac_calendar_connect");
  notifyStatus(status);
  return status;
}

/** Prompts for macOS Calendar access and seeds all visible calendars as Off. */
export async function connectMacCalendar(): Promise<MacCalendarStatus> {
  const status = await requestMacCalendarAccess();
  if (status !== "full") return status;

  await exclusiveMacRows(async () => {
    const [existing, remote] = await Promise.all([
      listExternalCalendars(),
      invoke<MacCalendarInfo[]>("mac_calendar_list"),
    ]);
    const plan = planMacCalendarSync(existing, remote);
    for (const item of plan.toAdd) {
      await insertExternalCalendar(item);
    }
  });
  notifyUpdated();
  return status;
}

/** Records `message` on a row unless it already says so; true when it wrote. */
async function recordError(calendar: DbExternalCalendar, message: string): Promise<boolean> {
  if (calendar.last_error === message) return false;
  await setExternalCalendarError(calendar.id, message);
  return true;
}

async function recordErrors(calendars: readonly DbExternalCalendar[], message: string): Promise<boolean> {
  let wrote = false;
  for (const cal of calendars) wrote = (await recordError(cal, message)) || wrote;
  return wrote;
}

/**
 * Fetches and replaces events for the given `import` Mac calendar rows. True
 * when a row changed, which raises `CALENDAR_UPDATED_EVENT`; events equal to
 * the stored ones and an error already on the row write nothing.
 */
export async function fetchMacCalendarRows(
  rows: readonly DbExternalCalendar[],
): Promise<boolean> {
  if (!isMacOS()) return false;
  const targets = rows.filter(
    (c) => c.source === "mac" && c.role === "import" && c.external_id,
  );
  if (targets.length === 0) return false;

  const status = await invoke<MacCalendarStatus>("mac_calendar_status");
  if (status !== "full") {
    const wrote = await recordErrors(targets, MAC_DENIED_MESSAGE);
    if (wrote) notifyUpdated();
    return wrote;
  }

  const identifiers = targets.map((c) => c.external_id!);
  let result: MacCalendarEvents;
  try {
    result = await invoke<MacCalendarEvents>("mac_calendar_events", { identifiers });
  } catch (err) {
    if (await recordErrors(targets, String(err))) notifyUpdated();
    throw err;
  }

  let wrote = false;
  for (const outcome of planMacImport(targets, result)) {
    if ("error" in outcome) {
      wrote = (await recordError(outcome.calendar, outcome.error)) || wrote;
      continue;
    }
    try {
      wrote = (await replaceExternalEvents(outcome.calendar.id, outcome.events)) || wrote;
    } catch (err) {
      wrote = (await recordError(outcome.calendar, String(err))) || wrote;
    }
  }
  if (wrote) notifyUpdated();
  return wrote;
}

/** Whether the student connected Mac Calendar for import: an Import or Off
 *  row exists. Export rows alone are not a connection, or Disconnect would
 *  undo itself on the next refresh. */
export function isMacImportConnected(calendars: readonly DbExternalCalendar[]): boolean {
  return calendars.some((c) => c.source === "mac" && c.role !== "export");
}

/**
 * Full Mac Calendar refresh (post-sync, calendar page Refresh, group Refresh):
 * re-lists calendars (new ones arrive as Off, vanished ones are removed with
 * their events) and re-imports every `import` row. No-op off macOS or while
 * Mac Calendar isn't connected for import. A refresh that finds nothing to
 * add, remove or import anew writes nothing and stays quiet.
 */
export async function refreshMacCalendars(): Promise<void> {
  if (!isMacOS()) return;
  const listed = await exclusiveMacRows(async () => {
    const existing = await listExternalCalendars();
    const macRows = existing.filter((c) => c.source === "mac");
    if (!isMacImportConnected(macRows)) return null;

    const status = await invoke<MacCalendarStatus>("mac_calendar_status");
    if (status !== "full") {
      const imports = macRows.filter((c) => c.role === "import");
      return { toImport: [], wrote: await recordErrors(imports, MAC_DENIED_MESSAGE) };
    }

    const remote = await invoke<MacCalendarInfo[]>("mac_calendar_list");
    const plan = planMacCalendarSync(macRows, remote);
    for (const gone of plan.toRemove) {
      await deleteExternalCalendar(gone.id);
    }
    for (const added of plan.toAdd) {
      await insertExternalCalendar(added);
    }
    return { toImport: plan.toImport, wrote: plan.toRemove.length + plan.toAdd.length > 0 };
  });
  if (listed === null) return;
  const imported = listed.toImport.length > 0 && (await fetchMacCalendarRows(listed.toImport));
  if (listed.wrote && !imported) notifyUpdated();
}

/** Removes all imported/off Mac calendar rows and their cached events. */
export async function disconnectMacCalendars(
  rows: readonly DbExternalCalendar[],
): Promise<void> {
  for (const cal of rows) {
    if (cal.source === "mac" && cal.role !== "export") {
      await deleteExternalCalendar(cal.id);
    }
  }
  notifyUpdated();
}
