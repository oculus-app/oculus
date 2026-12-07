import { getDb } from "./connection";

/** One exported item's mapping in `calendar_exports` (migration 78). */
export interface DbCalendarExport {
  calendar_id: number;
  oculus_id: string;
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

export async function upsertCalendarExport(row: DbCalendarExport): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO calendar_exports
       (calendar_id, oculus_id, external_id, fingerprint, remote_modified_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT(calendar_id, oculus_id) DO UPDATE SET
       external_id = excluded.external_id,
       fingerprint = excluded.fingerprint,
       remote_modified_at = excluded.remote_modified_at`,
    [
      row.calendar_id,
      row.oculus_id,
      row.external_id,
      row.fingerprint,
      row.remote_modified_at,
    ],
  );
}

export async function deleteCalendarExports(
  calendarId: number,
  oculusIds: readonly string[],
): Promise<void> {
  if (oculusIds.length === 0) return;
  const db = await getDb();
  for (const oculusId of oculusIds) {
    await db.execute(
      `DELETE FROM calendar_exports WHERE calendar_id = $1 AND oculus_id = $2`,
      [calendarId, oculusId],
    );
  }
}

export async function clearCalendarExports(calendarId: number): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM calendar_exports WHERE calendar_id = $1`, [calendarId]);
}
