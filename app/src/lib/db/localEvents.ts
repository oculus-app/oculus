import { getDb } from "./connection";

/** Raised after an in-app write to `local_events` so calendar export can
 *  debounce a push; skipped when export pull itself writes a pulled note. */
export const LOCAL_EVENT_WRITTEN_EVENT = "oculus:local-event-written";

function notifyLocalEventWritten(options?: LocalEventWriteOptions) {
  if (options?.skipExportDebounce || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(LOCAL_EVENT_WRITTEN_EVENT));
}

export interface LocalEventWriteOptions {
  /** True when calendar export pull applies a remote change, avoiding a loop. */
  skipExportDebounce?: boolean;
}

/** A calendar row the user wrote. Kept out of `calendar_events`, which every
 *  sync replaces. `subject_code` is NULL for a personal event. */
export interface DbLocalEvent {
  id: number;
  subject_id: number | null;
  subject_code: string | null;
  kind: string;              // 'due' | 'class' | 'note'
  title: string;
  start_at: string;          // ISO8601
  end_at: string | null;
  all_day: number;
  notes: string | null;
  source: string;            // 'manual' | 'agent' | 'calendar'
  created_at: string;
  /** Last edit; NULL on an older row never edited. */
  updated_at: string | null;
}

/** Every local event, oldest first (unwindowed, like `getCalendarEvents`). */
export async function getLocalEvents(): Promise<DbLocalEvent[]> {
  const db = await getDb();
  return db.select<DbLocalEvent[]>(
    `SELECT le.id, le.subject_id, s.code AS subject_code, le.kind, le.title,
            le.start_at, le.end_at, le.all_day, le.notes, le.source, le.created_at,
            le.updated_at
       FROM local_events le
       LEFT JOIN subjects s ON s.id = le.subject_id
      ORDER BY le.start_at ASC`,
  );
}

/** A local event as the editor holds it. `subjectId` null = "Personal";
 *  dates are ISO 8601 instants. */
export interface LocalEventInput {
  subjectId: number | null;
  /** `note`, `class` or `due`. */
  kind: string;
  title: string;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  notes: string | null;
  /** Defaults to `'manual'`; export pull passes `'calendar'`. */
  source?: string;
}

/** Write a local event and return its id (from `execute()`, for the pooled-
 *  connection reason in `startSyncRun`). */
export async function createLocalEvent(
  input: LocalEventInput,
  options?: LocalEventWriteOptions,
): Promise<number> {
  const db = await getDb();
  const res = await db.execute(
    `INSERT INTO local_events
       (subject_id, kind, title, start_at, end_at, all_day, notes, source, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, datetime('now'))`,
    [
      input.subjectId,
      input.kind,
      input.title,
      input.startAt,
      input.endAt,
      input.allDay ? 1 : 0,
      input.notes,
      input.source ?? "manual",
    ],
  );
  if (res.lastInsertId == null) throw new Error("local event insert returned no id");
  notifyLocalEventWritten(options);
  return res.lastInsertId;
}

/** Rewrite every editable column and stamp `updated_at`, which an export
 *  reads to tell which side changed a note. `source` is left as it was. */
export async function updateLocalEvent(
  id: number,
  input: LocalEventInput,
  options?: LocalEventWriteOptions,
): Promise<void> {
  const db = await getDb();
  await db.execute(
    `UPDATE local_events
        SET subject_id = $1, kind = $2, title = $3, start_at = $4,
            end_at = $5, all_day = $6, notes = $7, updated_at = datetime('now')
      WHERE id = $8`,
    [
      input.subjectId,
      input.kind,
      input.title,
      input.startAt,
      input.endAt,
      input.allDay ? 1 : 0,
      input.notes,
      id,
    ],
  );
  notifyLocalEventWritten(options);
}

/** The columns a note shows, plus `updated_at`, as `WHERE` terms matching
 *  `seen` from `$from`: a compare-and-set that sees an edit made since. */
function unchangedSince(seen: DbLocalEvent, from: number): { clause: string; values: unknown[] } {
  const columns: [string, unknown][] = [
    ["updated_at", seen.updated_at],
    ["subject_id", seen.subject_id],
    ["kind", seen.kind],
    ["title", seen.title],
    ["start_at", seen.start_at],
    ["end_at", seen.end_at],
    ["all_day", seen.all_day],
    ["notes", seen.notes],
  ];
  return {
    clause: columns.map(([column], i) => `${column} IS $${from + i}`).join(" AND "),
    values: columns.map(([, value]) => value),
  };
}

/** `updateLocalEvent` only while the row is still as `seen`, so a pulled
 *  Calendar edit never overwrites one made in Oculus meanwhile. Says
 *  whether it wrote. */
export async function updateLocalEventIfUnchanged(
  id: number,
  input: LocalEventInput,
  seen: DbLocalEvent,
  options?: LocalEventWriteOptions,
): Promise<boolean> {
  const db = await getDb();
  const unchanged = unchangedSince(seen, 9);
  const res = await db.execute(
    `UPDATE local_events
        SET subject_id = $1, kind = $2, title = $3, start_at = $4,
            end_at = $5, all_day = $6, notes = $7, updated_at = datetime('now')
      WHERE id = $8 AND ${unchanged.clause}`,
    [
      input.subjectId,
      input.kind,
      input.title,
      input.startAt,
      input.endAt,
      input.allDay ? 1 : 0,
      input.notes,
      id,
      ...unchanged.values,
    ],
  );
  if (res.rowsAffected === 0) return false;
  notifyLocalEventWritten(options);
  return true;
}

/** `deleteLocalEvent` only while the row is still as `seen`. */
export async function deleteLocalEventIfUnchanged(
  id: number,
  seen: DbLocalEvent,
  options?: LocalEventWriteOptions,
): Promise<boolean> {
  const db = await getDb();
  const unchanged = unchangedSince(seen, 2);
  const res = await db.execute(`DELETE FROM local_events WHERE id = $1 AND ${unchanged.clause}`, [
    id,
    ...unchanged.values,
  ]);
  if (res.rowsAffected === 0) return false;
  notifyLocalEventWritten(options);
  return true;
}

export async function deleteLocalEvent(
  id: number,
  options?: LocalEventWriteOptions,
): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM local_events WHERE id = $1`, [id]);
  notifyLocalEventWritten(options);
}
