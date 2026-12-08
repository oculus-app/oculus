/** The export commands' shapes; each mirrors its struct in
 *  `app/src-tauri/src/sources/mac_calendar/export/mod.rs`. */

/** One event read from one of Oculus's calendars. */
export interface MacExportEvent {
  calendarIdentifier: string;
  /** `calendarItemIdentifier`, which a CalDAV sync can change. */
  itemId: string;
  /** `calendarItemExternalIdentifier`, the server's UID: the fallback. */
  externalId: string | null;
  title: string;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
  lastModifiedAt: string | null;
}

export interface MacExportReadResult {
  calendarExists: boolean;
  events: MacExportEvent[];
}

export interface MacExportKnownRef {
  itemId: string;
  externalId: string | null;
}

export interface MacExportWriteEvent {
  oculusId: string;
  title: string;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
  /** A note keeps a location or URL the student added in Calendar. */
  preserveRemoteExtras: boolean;
}

export interface MacExportUpdateOp {
  target: MacExportKnownRef;
  event: MacExportWriteEvent;
}

export interface MacExportDeleteOp {
  oculusId: string;
  target: MacExportKnownRef;
}

export interface MacExportBatch {
  creates: MacExportWriteEvent[];
  updates: MacExportUpdateOp[];
  deletes: MacExportDeleteOp[];
}

export interface MacExportSaved {
  oculusId: string;
  itemId: string;
  externalId: string | null;
  lastModifiedAt: string | null;
}

/** `mac_calendar_delete_export`'s `TurnOffOutcome`. */
export type MacExportTurnOff = "removed" | "kept" | "gone";

export interface MacExportApplyResult {
  saved: MacExportSaved[];
  deleted: string[];
}

/** `calendar_exports.external_id` holds both identifiers, tab-separated
 *  when they differ, so the table needs no second column. */
export function encodeRemoteIds(ref: MacExportKnownRef): string {
  const ext = ref.externalId?.trim();
  return ext && ext !== ref.itemId ? `${ref.itemId}\t${ext}` : ref.itemId;
}

export function decodeRemoteIds(stored: string): MacExportKnownRef {
  const tab = stored.indexOf("\t");
  if (tab === -1) return { itemId: stored, externalId: stored || null };
  return { itemId: stored.slice(0, tab), externalId: stored.slice(tab + 1).trim() || null };
}
