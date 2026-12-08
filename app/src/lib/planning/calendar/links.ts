import { invoke } from "@tauri-apps/api/core";
import {
  deleteExternalCalendar,
  insertExternalCalendar,
  listExternalCalendars,
  replaceExternalEvents,
  setExternalCalendarError,
  type DbExternalCalendar,
  type ExternalEventData,
} from "@/lib/db";
import { CALENDAR_UPDATED_EVENT } from "./model";

/** Shown on a calendar row when a repeating rule hits the 5,000-event cap. */
export const LINK_TRUNCATED_NOTICE =
  "Stopped at 5,000 events — a repeating rule was too long.";

/** One parsed occurrence before its `ext_<id>_` prefix is attached. */
export interface ParsedLinkEvent {
  key: string;
  title: string;
  start_at: string;
  end_at: string | null;
  all_day: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
}

export interface LinkProbeResult {
  cal_name: string | null;
  events: ParsedLinkEvent[];
  truncated: boolean;
}

export interface LinkFetchResult {
  events: ExternalEventData[];
  truncated: boolean;
}

function errorReason(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error:\s*/, "").trim() || "unknown error";
}

function notifyCalendarUpdated(): void {
  window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT));
}

function toLinkRows(
  calendarId: number,
  events: readonly ParsedLinkEvent[],
): ExternalEventData[] {
  return events.map((e) => ({
    id: `ext_${calendarId}_${e.key}`,
    title: e.title,
    start_at: e.start_at,
    end_at: e.end_at,
    all_day: e.all_day,
    location: e.location,
    description: e.description,
    url: e.url,
  }));
}

/** Fetches and parses a pasted calendar link once without saving it. */
export function probeCalendarLink(url: string): Promise<LinkProbeResult> {
  return invoke<LinkProbeResult>("calendar_link_probe", { url });
}

/** Stores or replaces the secret address for a link calendar in keyd/keychain. */
export function setCalendarLinkUrl(calendarId: number, url: string): Promise<void> {
  return invoke<void>("calendar_link_set_url", { calendarId, url });
}

/** Removes a link calendar's stored secret address from keyd/keychain. */
export function deleteCalendarLinkUrl(calendarId: number): Promise<void> {
  return invoke<void>("calendar_link_delete_url", { calendarId });
}

/** Fetches and parses a saved link calendar through keyd (or keychain fallback). */
export function fetchCalendarLink(calendarId: number): Promise<LinkFetchResult> {
  return invoke<LinkFetchResult>("calendar_link_fetch", { calendarId });
}

/**
 * Validates and fetches a new calendar link once, then creates the calendar
 * row, saves its secret address and writes its events. Leaves no row behind on
 * failure.
 */
export async function addCalendarLink(input: {
  url: string;
  name: string;
  color: string;
}): Promise<number> {
  const probed = await probeCalendarLink(input.url);
  const name = input.name.trim() || probed.cal_name?.trim() || "Calendar link";
  const id = await insertExternalCalendar({
    source: "link",
    name,
    color: input.color,
    role: "import",
  });
  try {
    await setCalendarLinkUrl(id, input.url);
    await replaceExternalEvents(id, toLinkRows(id, probed.events));
    if (probed.truncated) {
      await setExternalCalendarError(id, LINK_TRUNCATED_NOTICE);
    }
  } catch (err) {
    await deleteCalendarLinkUrl(id).catch(() => {});
    await deleteExternalCalendar(id).catch(() => {});
    throw err;
  }
  notifyCalendarUpdated();
  return id;
}

/**
 * Validates and fetches a replacement address before overwriting the saved
 * secret or events; on failure, the existing secret and events stay intact.
 */
export async function changeCalendarLinkAddress(
  calendarId: number,
  url: string,
): Promise<void> {
  const probed = await probeCalendarLink(url);
  await setCalendarLinkUrl(calendarId, url);
  await replaceExternalEvents(calendarId, toLinkRows(calendarId, probed.events));
  if (probed.truncated) {
    await setExternalCalendarError(calendarId, LINK_TRUNCATED_NOTICE);
  }
  notifyCalendarUpdated();
}

/**
 * Refreshes the given link calendars (or every imported link calendar when
 * omitted). Per-calendar failures record `last_error` while keeping old events
 * and are returned for callers that also log or show a summary. A refresh
 * that changed no row raises no `CALENDAR_UPDATED_EVENT`.
 */
export async function refreshLinkCalendars(
  calendars?: readonly DbExternalCalendar[],
): Promise<string[]> {
  const targets =
    calendars ??
    (await listExternalCalendars()).filter((c) => c.source === "link" && c.role === "import");
  if (targets.length === 0) return [];

  const failures: string[] = [];
  let wrote = false;
  for (const cal of targets) {
    try {
      const res = await fetchCalendarLink(cal.id);
      wrote = (await replaceExternalEvents(cal.id, res.events)) || wrote;
      if (res.truncated) {
        await setExternalCalendarError(cal.id, LINK_TRUNCATED_NOTICE);
        wrote = true;
      }
    } catch (err) {
      const reason = errorReason(err);
      if (cal.last_error !== reason) {
        await setExternalCalendarError(cal.id, reason).catch(() => {});
        wrote = true;
      }
      failures.push(`${cal.name}: ${reason}`);
    }
  }
  if (wrote) notifyCalendarUpdated();
  return failures;
}

/** Formats a link fetch/parse failure for the Add and Change address dialogs. */
export function formatLinkDialogError(err: unknown): string {
  return `Oculus couldn't read that calendar: ${errorReason(err)}`;
}
