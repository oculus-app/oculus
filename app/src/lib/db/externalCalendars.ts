import { invoke } from "@tauri-apps/api/core";
import { getDb } from "./connection";

/** Where an imported calendar comes from: a pasted `.ics` link or the Mac's Calendar. */
export type ExternalSource = "link" | "mac";

/** `import` draws its events; `off` is listed but not read; `export` is a
 *  calendar Oculus writes into. */
export type ExternalRole = "import" | "off" | "export";

/** Which of Oculus's three calendars an export row is (migration 79): Oculus,
 *  Oculus Classes or Oculus Deadlines. */
export type ExportSlot = "own" | "classes" | "deadlines";

/** An `external_calendars` row (migration 78), with how many events it holds. */
export interface DbExternalCalendar {
  id: number;
  source: ExternalSource;
  /** The Mac's calendar identifier; NULL for a link. */
  external_id: string | null;
  name: string;
  /** "iCloud", "Google · sam@…"; NULL for a link. */
  account: string | null;
  /** A tag palette key (`TAG_COLORS`). */
  color: string;
  role: ExternalRole;
  agent_visible: number;
  /** JSON array of `CalKind`; export rows only. */
  export_layers: string | null;
  /** NULL for every row but an export row. */
  export_slot: ExportSlot | null;
  synced_at: string | null;
  last_error: string | null;
  created_at: string;
  event_count: number;
}

/** Every connected calendar, grouped by source, oldest first. */
export async function listExternalCalendars(): Promise<DbExternalCalendar[]> {
  const db = await getDb();
  return db.select<DbExternalCalendar[]>(
    `SELECT c.id, c.source, c.external_id, c.name, c.account, c.color, c.role,
            c.agent_visible, c.export_layers, c.export_slot, c.synced_at, c.last_error, c.created_at,
            (SELECT COUNT(*) FROM external_events e WHERE e.calendar_id = c.id) AS event_count
       FROM external_calendars c
      ORDER BY c.source, c.id`,
  );
}

export interface NewExternalCalendar {
  source: ExternalSource;
  externalId?: string | null;
  name: string;
  account?: string | null;
  color: string;
  role: ExternalRole;
  agentVisible?: boolean;
  exportLayers?: string[] | null;
  exportSlot?: ExportSlot | null;
}

/** Add a calendar and return its id (from `execute()`, for the pooled-
 *  connection reason in `startSyncRun`). */
export async function insertExternalCalendar(input: NewExternalCalendar): Promise<number> {
  const db = await getDb();
  const res = await db.execute(
    `INSERT INTO external_calendars
       (source, external_id, name, account, color, role, agent_visible, export_layers, export_slot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      input.source,
      input.externalId ?? null,
      input.name,
      input.account ?? null,
      input.color,
      input.role,
      input.agentVisible ? 1 : 0,
      input.exportLayers ? JSON.stringify(input.exportLayers) : null,
      input.exportSlot ?? null,
    ],
  );
  if (res.lastInsertId == null) throw new Error("calendar insert returned no id");
  return res.lastInsertId;
}

/** What Settings, or an export recreating its calendar, can change on a
 *  calendar; a field left out keeps its value. */
export interface ExternalCalendarPatch {
  name?: string;
  color?: string;
  role?: ExternalRole;
  agentVisible?: boolean;
  exportLayers?: string[] | null;
  externalId?: string | null;
  account?: string | null;
}

export async function updateExternalCalendar(id: number, patch: ExternalCalendarPatch): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  const set = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (patch.name !== undefined) set("name", patch.name);
  if (patch.color !== undefined) set("color", patch.color);
  if (patch.role !== undefined) set("role", patch.role);
  if (patch.agentVisible !== undefined) set("agent_visible", patch.agentVisible ? 1 : 0);
  if (patch.exportLayers !== undefined) {
    set("export_layers", patch.exportLayers ? JSON.stringify(patch.exportLayers) : null);
  }
  if (patch.externalId !== undefined) set("external_id", patch.externalId);
  if (patch.account !== undefined) set("account", patch.account);
  if (sets.length === 0) return;
  const db = await getDb();
  values.push(id);
  await db.execute(`UPDATE external_calendars SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
}

/** Remove a calendar with its events and export records. Children go first
 *  and by hand: the cascades need `foreign_keys`, which a connection may lack. */
export async function deleteExternalCalendar(id: number): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM external_events WHERE calendar_id = $1`, [id]);
  await db.execute(`DELETE FROM calendar_exports WHERE calendar_id = $1`, [id]);
  await db.execute(`DELETE FROM external_calendars WHERE id = $1`, [id]);
}

/** Record a failed refresh; the calendar keeps its last good events. */
export async function setExternalCalendarError(id: number, message: string): Promise<void> {
  const db = await getDb();
  await db.execute(`UPDATE external_calendars SET last_error = $1 WHERE id = $2`, [message, id]);
}

/** Stamp `synced_at` and set `last_error` (`null` clears it). */
export async function markExternalCalendarSynced(
  id: number,
  error: string | null = null,
): Promise<void> {
  const db = await getDb();
  await db.execute(
    `UPDATE external_calendars SET synced_at = datetime('now'), last_error = $1 WHERE id = $2`,
    [error, id],
  );
}

/** One imported occurrence as a source hands it over; mirrors `ExternalEvent`
 *  in `app/src-tauri/src/db/store/external_calendars.rs`, whose comment says
 *  how times and ids are written. */
export interface ExternalEventData {
  id: string;
  title: string;
  start_at: string;
  end_at: string | null;
  all_day: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
}

/**
 * Swap a calendar's events for what its source just returned, then stamp
 * `synced_at` and clear `last_error`. Rust runs it in one transaction
 * (`store::replace_external_events`, the CLI's writer too), which the SQL
 * plugin's pooled connections cannot. False when the events equal the stored
 * ones and the row had no error: nothing was written.
 */
export function replaceExternalEvents(calendarId: number, events: ExternalEventData[]): Promise<boolean> {
  return invoke<boolean>("external_events_replace", { calendarId, events });
}

/** An `external_events` row from a calendar set to Import, with its calendar. */
export interface DbImportedEvent {
  id: string;
  calendar_id: number;
  calendar_name: string;
  calendar_color: string;
  title: string;
  start_at: string;
  end_at: string | null;
  all_day: number;
  location: string | null;
  description: string | null;
  url: string | null;
}

/** Every event of every imported calendar, oldest first (unwindowed, like
 *  `getCalendarEvents`; a source keeps its own window). */
export async function getImportedEvents(): Promise<DbImportedEvent[]> {
  const db = await getDb();
  return db.select<DbImportedEvent[]>(
    `SELECT e.id, e.calendar_id, c.name AS calendar_name, c.color AS calendar_color,
            e.title, e.start_at, e.end_at, e.all_day, e.location, e.description, e.url
       FROM external_events e
       JOIN external_calendars c ON c.id = e.calendar_id
      WHERE c.role = 'import'
      ORDER BY e.start_at ASC`,
  );
}
