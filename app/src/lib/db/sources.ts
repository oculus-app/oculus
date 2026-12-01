import { getDb } from "./connection";
import type { ChatSources, SourceRef, SourceSetting } from "@/lib/harness/types";

/** A chat's saved sources, as `harness/sources.rs` stores them. */
export async function getThreadSources(threadId: number): Promise<ChatSources> {
  const db = await getDb();
  const [chats, rows] = await Promise.all([
    db.select<{ setting: SourceSetting | null }[]>(
      `SELECT source_setting AS setting FROM harness_threads WHERE id = $1`,
      [threadId],
    ),
    db.select<{ file_id: number | null; path: string }[]>(THREAD_SOURCES_SQL, [threadId]),
  ]);
  return {
    setting: chats[0]?.setting ?? "subject",
    items: rows.map((r) => (r.file_id == null ? { path: r.path } : { fileId: r.file_id, path: r.path })),
  };
}

export const THREAD_SOURCES_SQL = `SELECT file_id, path FROM harness_thread_sources WHERE thread_id = $1 ORDER BY ordinal`;

/** A saved source as it stands now. */
export interface ResolvedSource extends SourceRef {
  /** Where it is now (a moved file's new path), or was last known. */
  path: string;
  filename: string;
  category: string | null;
  /** Its file is gone, or outside the chat's subject: no prompt names it. */
  missing: boolean;
}

/** A source before the library has answered for it, or one it no longer has. */
export function unresolvedSource(source: SourceRef, missing: boolean): ResolvedSource {
  const filename = source.path.split("/").filter(Boolean).pop() ?? source.path;
  return { ...source, filename, category: null, missing };
}

/**
 * Each of `items` as the library holds it, in their order, by the rule Rust
 * sends them by (`harness/sources.rs`): a file by its id, a folder while it
 * holds a file, either only inside `subjectId` (null: anywhere).
 */
export async function resolveSources(items: SourceRef[], subjectId: number | null): Promise<ResolvedSource[]> {
  if (!items.length) return [];
  const db = await getDb();
  const ids = items.flatMap((s) => (s.fileId != null ? [s.fileId] : []));
  const files = new Map<number, { filename: string; relative_path: string; category: string | null }>();
  if (ids.length) {
    const rows = await db.select<{ id: number; filename: string; relative_path: string; category: string | null }[]>(
      sourceFilesSql(ids.length),
      [subjectId, ...ids],
    );
    for (const row of rows) files.set(row.id, row);
  }
  return Promise.all(
    items.map(async (source) => {
      if (source.fileId != null) {
        const file = files.get(source.fileId);
        if (!file) return unresolvedSource(source, true);
        return {
          ...source,
          path: file.relative_path,
          filename: file.filename,
          category: file.category,
          missing: false,
        };
      }
      const held = await db.select<unknown[]>(SOURCE_FOLDER_SQL, [subjectId, source.path]);
      return unresolvedSource(source, held.length === 0);
    }),
  );
}

/** `$1` the subject, then `count` file ids: SQLite numbers placeholders by
 *  first appearance. */
export function sourceFilesSql(count: number): string {
  const marks = Array.from({ length: count }, (_, i) => `$${i + 2}`).join(", ");
  return `SELECT id, filename, relative_path, category FROM files
     WHERE ($1 IS NULL OR subject_id = $1) AND id IN (${marks})`;
}

/** A row when the folder `$2` (ending in `/`) holds a file in subject `$1`.
 *  Compared with `substr`, since `LIKE`'s `_` is in most paths. */
export const SOURCE_FOLDER_SQL = `SELECT 1 AS held FROM files
     WHERE ($1 IS NULL OR subject_id = $1) AND substr(relative_path, 1, length($2)) = $2 LIMIT 1`;
