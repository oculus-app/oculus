import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { getFilesForSubject, type DbFile } from "@/lib/db";
import { FILE_ACCESSED_EVENT } from "@/lib/files/openFile";
import { WHITEBOARDS_CHANGED_EVENT } from "@/lib/whiteboard/files";
import { DOCUMENTS_CHANGED_EVENT } from "@/lib/notes/documents";
import { DRIVE_CHANGED_EVENT } from "@/lib/drive/listing";
import { WORKSPACE_RESYNCED_EVENT } from "@/lib/ed/workspace";
import { FILE_SCRAPED_EVENT, type FileScraped } from "@/lib/pipeline/syncRunner";
import { useWindowEvent } from "@/hooks/backend/useEvents";
import { useReloadScheduler } from "@/hooks/data/useReloadScheduler";
import { createPendingReader } from "@/lib/platform/pendingRead";

const readFiles = createPendingReader(getFilesForSubject);
const SCRAPE_RELOAD_MS = 400;

/** The `files.category` values (`category_of` in
 *  `app/src-tauri/src/library/layout/category.rs`), each always listed. */
const KNOWN_CATEGORIES = [
  "home", "syllabus", "module", "page", "file", "upload", "document", "whiteboard", "notebook",
  "announcement", "assignment", "quiz", "ed", "lessons", "image", "other",
] as const;
type KnownCategory = (typeof KNOWN_CATEGORIES)[number];

export function useSubjectFiles(subjectId: number | null) {
  const [files, setFiles] = useState<DbFile[]>([]);
  const [loadedSubjectId, setLoadedSubjectId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ subjectId: number; error: string } | null>(null);

  const run = useRef(0);
  const load = useCallback(async (id: number, fresh: boolean, background = false) => {
    const token = ++run.current;
    if (!background) {
      setLoading(true);
      setFailure(null);
    }
    try {
      const rows = await readFiles(id, fresh);
      if (token === run.current) {
        setFiles(rows);
        setLoadedSubjectId(id);
        setFailure(null);
      }
      return rows;
    } catch (error) {
      if (token === run.current) setFailure({ subjectId: id, error: String(error) });
      throw error;
    } finally {
      if (token === run.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subjectId == null) {
      run.current++;
      setFiles([]);
      setLoadedSubjectId(null);
      setLoading(false);
      return;
    }
    void load(subjectId, false, false).catch((e) => console.error("read subject files failed", e));
    return () => { run.current++; };
  }, [subjectId, load]);

  const reloadBackground = useCallback(() => {
    if (subjectId == null) return;
    return load(subjectId, true, true).catch((e) => console.error("read subject files failed", e));
  }, [subjectId, load]);

  const reload = useCallback(() => {
    void reloadBackground();
  }, [reloadBackground]);

  const scheduleScrapeReload = useReloadScheduler(
    reloadBackground,
    { intervalMs: SCRAPE_RELOAD_MS, leading: true },
    subjectId,
  );

  // These events change `files` rows (an open stamps last_accessed_at, Drive
  // moves and renames, a challenge's resync), so every list of a subject's
  // files refetches here rather than page by page.
  useWindowEvent([FILE_ACCESSED_EVENT, DOCUMENTS_CHANGED_EVENT, WHITEBOARDS_CHANGED_EVENT, DRIVE_CHANGED_EVENT, WORKSPACE_RESYNCED_EVENT], (event) => {
    const changedId = (event as CustomEvent<{ subjectId?: number } | undefined>).detail?.subjectId;
    if (subjectId != null && (changedId == null || changedId === subjectId)) reload();
  });

  useWindowEvent(FILE_SCRAPED_EVENT, (event) => {
    const changedId = (event as CustomEvent<FileScraped | undefined>).detail?.subject_id;
    if (subjectId != null && (changedId == null || changedId === subjectId)) scheduleScrapeReload();
  });

  // Every category gets a list, the ones pages read always present; one
  // Rust adds later still lands, so no file drops out of a view.
  const byCategory = useMemo(() => {
    const groups: Record<string, DbFile[]> & Record<KnownCategory, DbFile[]> = Object.fromEntries(
      KNOWN_CATEGORIES.map((c) => [c, [] as DbFile[]]),
    ) as Record<KnownCategory, DbFile[]>;
    for (const file of files) (groups[file.category ?? "other"] ??= []).push(file);
    return groups;
  }, [files]);

  return { files, loading, loaded: subjectId != null && loadedSubjectId === subjectId, byCategory, reload,
    error: failure?.subjectId === subjectId ? failure.error : null };
}
