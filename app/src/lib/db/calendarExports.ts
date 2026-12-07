import { invoke } from "@tauri-apps/api/core";
import { getDb } from "./connection";

/** One exported item's mapping in `calendar_exports` (migration 78). */
export interface DbCalendarExport {
  calendar_id: number;
  oculus_id: string;
  /** Empty while planned: written before its Calendar save (`runExport`). */
  external_id: string;
  fingerprint: string;
  remote_modified_at: string | null;
}

export async function listCalendarExports(calendarId: number): Promise<DbCalendarExport[]> {
  const db = await getDb();
  return db.select<DbCalendarExport[]>(
    `SELECT calendar_id, oculus_id, external_id, fingerprint, remote_modified_at
       FROM calendar_exports
      WHERE calendar_id = $1`,
    [calendarId],
  );
}

/** Upserts `rows` and deletes `deletes` in one transaction
 *  (`calendar_exports_write`), so a quit never keeps half a step's writes. */
export async function writeCalendarExports(
  calendarId: number,
  rows: readonly DbCalendarExport[],
  deletes: readonly string[],
): Promise<void> {
  if (rows.length === 0 && deletes.length === 0) return;
  await invoke("calendar_exports_write", { calendarId, rows, deletes });
}

export async function clearCalendarExports(calendarId: number): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM calendar_exports WHERE calendar_id = $1`, [calendarId]);
}
