import { getDb } from "@/lib/db/connection";
import type { LibraryFileHit } from "@/lib/db";
import { sqliteUtcToMs } from "@/lib/format/format";
import { addDays } from "./days";
import { hoursByDay, type DayHours } from "./hours";
import { TYPE_GROUPS, typeGroup, type TypeGroup } from "./byType";

// One local day's activity for Home's day view, from tables the app already
// writes: time per hour (`usage_hours`), per kind and subject
// (`usage_context_hours`), the cards reviewed, the chats written in, the notes
// edited, and the lectures and files whose last open fell on the day. Those
// two keep one stamp each, so an item opened again later is listed on the
// later day only (docs/shell.md, "Home").

/** A thing the student worked on that day, newest first in `ActivityDay`. */
export type DayEntry =
  | {
      kind: "lecture";
      at: number;
      lecture: { id: string; subject_id: number; title: string; subject_code: string };
    }
  | { kind: "file"; at: number; file: LibraryFileHit; edited: boolean }
  | { kind: "chat"; at: number; thread: { id: number; title: string | null; subject_id: number | null }; messages: number }
  | { kind: "review"; at: number; subjectId: number | null; cards: number; practice: boolean };

export interface ActivityDay {
  /** Active seconds in each local hour, midnight first. */
  hours: DayHours;
  active: number;
  /** Active seconds per type group, in `TYPE_GROUPS` order, none at zero. */
  types: { group: TypeGroup; seconds: number }[];
  /** Active seconds per subject (0 = no subject), most first. */
  subjects: { subjectId: number; seconds: number }[];
  entries: DayEntry[];
}

/** The day's bounds as UTC `YYYY-MM-DD HH:MM:SS`, the shape `datetime('now')`
 *  writes, so a stamp in `[start, end)` fell on the local day `key`. */
export function dayBounds(key: string): { start: string; end: string } {
  const [y, m, d] = key.split("-").map(Number);
  const first = new Date(y, m - 1, d);
  const utc = (t: Date) => t.toISOString().slice(0, 19).replace("T", " ");
  return { start: utc(first), end: utc(addDays(first, 1)) };
}

/** What the reads return, before it is shaped into an `ActivityDay`. */
export interface DayRows {
  hours: { hour: string; active: number }[];
  contexts: { kind: string; subject_id: number; active: number }[];
  lectures: { id: string; subject_id: number; title: string; subject_code: string; at: string }[];
  files: (LibraryFileHit & { at: string })[];
  notes: (LibraryFileHit & { at: string })[];
  chats: { id: number; title: string | null; subject_id: number | null; messages: number; at: string }[];
  reviews: { subject_id: number | null; scheduled: number; cards: number; at: string }[];
}

/** Shapes one day's rows; pure. A file both opened and edited is one entry,
 *  marked edited, at the later of the two. */
export function shapeDay(key: string, rows: DayRows): ActivityDay {
  const hours = hoursByDay(rows.hours).get(key) ?? new Array<number>(24).fill(0);

  const byGroup = new Map<TypeGroup, number>();
  const bySubject = new Map<number, number>();
  for (const r of rows.contexts) {
    if (!(r.active > 0)) continue;
    const g = typeGroup(r.kind);
    byGroup.set(g, (byGroup.get(g) ?? 0) + r.active);
    bySubject.set(r.subject_id, (bySubject.get(r.subject_id) ?? 0) + r.active);
  }

  const entries: DayEntry[] = [];
  const ms = (at: string) => sqliteUtcToMs(at) ?? 0;
  for (const l of rows.lectures) {
    const { at, ...lecture } = l;
    entries.push({ kind: "lecture", at: ms(at), lecture });
  }
  const files = new Map<number, Extract<DayEntry, { kind: "file" }>>();
  for (const [list, edited] of [
    [rows.files, false],
    [rows.notes, true],
  ] as const) {
    for (const { at, ...file } of list) {
      const seen = files.get(file.id);
      const t = ms(at);
      if (seen) {
        seen.edited ||= edited;
        seen.at = Math.max(seen.at, t);
      } else files.set(file.id, { kind: "file", at: t, file, edited });
    }
  }
  entries.push(...files.values());
  for (const { at, messages, ...thread } of rows.chats) {
    if (messages > 0) entries.push({ kind: "chat", at: ms(at), thread, messages });
  }
  for (const r of rows.reviews) {
    if (r.cards > 0)
      entries.push({ kind: "review", at: ms(r.at), subjectId: r.subject_id, cards: r.cards, practice: r.scheduled === 0 });
  }
  entries.sort((a, b) => b.at - a.at);

  return {
    hours,
    active: hours.reduce((a, b) => a + b, 0),
    types: TYPE_GROUPS.flatMap((group) => {
      const seconds = byGroup.get(group) ?? 0;
      return seconds > 0 ? [{ group, seconds }] : [];
    }),
    subjects: [...bySubject]
      .map(([subjectId, seconds]) => ({ subjectId, seconds }))
      .sort((a, b) => b.seconds - a.seconds || a.subjectId - b.subjectId),
    entries,
  };
}

/** Time in lectures and in files that day with nothing of that kind listed:
 *  their last open fell on a later day, or they were never stamped. */
export function unlistedTime(day: ActivityDay): { lectures: number; files: number } {
  const seconds = (g: TypeGroup) => day.types.find((t) => t.group === g)?.seconds ?? 0;
  const has = (kind: DayEntry["kind"]) => day.entries.some((e) => e.kind === kind);
  return {
    lectures: has("lecture") ? 0 : seconds("lectures"),
    files: has("file") ? 0 : seconds("files"),
  };
}

/** One local day's activity (`key` is `YYYY-MM-DD`). */
export async function loadDayActivity(key: string): Promise<ActivityDay> {
  const db = await getDb();
  const { start, end } = dayBounds(key);
  // The usage tables arrived later than the rest; an older database has none.
  const rows = async <T>(sql: string, params: unknown[]): Promise<T[]> => {
    try {
      return await db.select<T[]>(sql, params);
    } catch (e) {
      if (String(e).includes("no such table")) return [];
      throw e;
    }
  };
  const [hours, contexts, lectures, files, notes, chats, reviews] = await Promise.all([
    rows<DayRows["hours"][number]>(
      `SELECT hour, active_seconds AS active FROM usage_hours WHERE substr(hour, 1, 10) = $1`,
      [key],
    ),
    rows<DayRows["contexts"][number]>(
      `SELECT kind, subject_id, SUM(active_seconds) AS active
       FROM usage_context_hours WHERE substr(hour, 1, 10) = $1
       GROUP BY kind, subject_id`,
      [key],
    ),
    rows<DayRows["lectures"][number]>(
      `SELECT l.id, l.subject_id, l.title, s.code AS subject_code, l.last_watched_at AS at
       FROM lectures l JOIN subjects s ON s.id = l.subject_id
       WHERE l.last_watched_at >= $1 AND l.last_watched_at < $2`,
      [start, end],
    ),
    rows<DayRows["files"][number]>(
      `SELECT f.*, s.code AS subject_code, f.last_accessed_at AS at
       FROM files f JOIN subjects s ON s.id = f.subject_id
       WHERE f.last_accessed_at >= $1 AND f.last_accessed_at < $2`,
      [start, end],
    ),
    rows<DayRows["notes"][number]>(
      `SELECT f.*, s.code AS subject_code, MAX(v.created_at) AS at
       FROM document_versions v
       JOIN files f ON f.id = v.file_id
       JOIN subjects s ON s.id = f.subject_id
       WHERE v.created_at >= $1 AND v.created_at < $2
       GROUP BY f.id`,
      [start, end],
    ),
    // The student's own messages; a subagent's thread is its parent's work.
    rows<DayRows["chats"][number]>(
      `SELECT t.id, t.title, t.subject_id, COUNT(*) AS messages, MAX(i.created_at) AS at
       FROM harness_items i JOIN harness_threads t ON t.id = i.thread_id
       WHERE i.kind IN ('user', 'steer') AND t.parent_thread_id IS NULL
         AND i.created_at >= $1 AND i.created_at < $2
       GROUP BY t.id`,
      [start, end],
    ),
    // `at` is ISO with a `Z`; `datetime` brings it to the bounds' shape.
    rows<DayRows["reviews"][number]>(
      `SELECT i.subject_id, r.scheduled, COUNT(DISTINCT r.item_id) AS cards, MAX(r.at) AS at
       FROM revision_reviews r JOIN revision_items i ON i.id = r.item_id
       WHERE datetime(r.at) >= $1 AND datetime(r.at) < $2
       GROUP BY i.subject_id, r.scheduled`,
      [start, end],
    ),
  ]);
  return shapeDay(key, { hours, contexts, lectures, files, notes, chats, reviews });
}
