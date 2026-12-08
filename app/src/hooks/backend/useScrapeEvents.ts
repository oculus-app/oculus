import {
  upsertFile, finishSyncRun, addLog, deleteFileRow, getFileByRelativePath,
  addSyncRunFile, markFileContentChanged, resetFilePipeline,
  type SyncFileAction,
} from "@/lib/db";
import { queueSyncEvent, useSyncStore } from "@/stores/sync/syncStore";
import type { SyncProgress } from "@/stores/sync/syncStore";
import { isPdfBacked, isPipelineFile } from "@/lib/files/fileTypes";
import { afterScrape } from "@/lib/pipeline/alongside";
import { FILE_SCRAPED_EVENT, type FileScraped } from "@/lib/pipeline/syncRunner";
import { forgetPageSnapshots } from "@/lib/whiteboard/snapshots";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { STAGES_RESTARTED, parseStatuses, pipeline } from "./pipelineEvents";
import type { PipelineBatchUpdate } from "@/stores/sync/pipelineStore";

export interface ScrapeFilePayload {
  subject_id: number;
  relative_path: string;
  size_bytes: number;
  category: string | null;
  canvas_id: number | null;
  source_url: string | null;
  source_created_at: string | null;
  source_updated_at: string | null;
  action: SyncFileAction | "removed";
}

export interface ScrapeFilesBatchPayload {
  events: ScrapeFilePayload[];
  removedIds?: Record<string, number>;
}

/** Apply a `scrape-files-batch` payload whose DB rows Rust has already
 *  committed: updates the pipeline table in one write, forgets snapshots of
 *  deleted rows, and notifies subject/folder views. */
export function applyScrapedBatch(
  payload: ScrapeFilesBatchPayload,
  forget: (fileId: number) => void = forgetPageSnapshots,
  dispatch: (detail: FileScraped) => void = (detail) =>
    window.dispatchEvent(new CustomEvent<FileScraped>(FILE_SCRAPED_EVENT, { detail })),
): void {
  const now = Date.now();
  const updates: PipelineBatchUpdate[] = [];
  for (const f of payload.events) {
    if (f.action === "removed") continue;
    if (!isPipelineFile(f.relative_path)) continue;
    if (f.action === "unchanged") {
      updates.push({ kind: "confirm", relativePath: f.relative_path });
    } else if (f.action === "updated") {
      updates.push({
        kind: "touch",
        relativePath: f.relative_path,
        subjectId: f.subject_id,
        patch: { download: "done", downloadedAt: now, ...STAGES_RESTARTED },
      });
    } else {
      updates.push({
        kind: "touch",
        relativePath: f.relative_path,
        subjectId: f.subject_id,
        patch: { download: "done", downloadedAt: now },
      });
    }
  }
  if (updates.length > 0) pipeline().touchBatch(updates);
  if (payload.removedIds) {
    for (const id of Object.values(payload.removedIds)) forget(id);
  }
  for (const f of payload.events) {
    dispatch({ subject_id: f.subject_id, canvas_id: f.canvas_id, relative_path: f.relative_path });
  }
}

/** Sync (scrape) events: progress, per-file results, the run's end. */
export function useScrapeEvents() {
  useTauriEvent<{ runId: number; subjects: { id: number; code: string }[] }>("scrape-started", (e) => {
    useSyncStore.getState().begin(e.payload.runId, e.payload.subjects);
  });
  // A tagged event belongs only to the run this store tracks.
  const theirs = (runId?: number) => runId != null && runId !== useSyncStore.getState().runId;
  useTauriEvent<SyncProgress & { runId?: number }>("scrape-progress", (e) => {
    if (theirs(e.payload.runId)) return;
    queueSyncEvent({ kind: "progress", progress: e.payload });
  });
  useTauriEvent<{ done: number; total: number; runId?: number }>("scrape-subjects", (e) => {
    if (theirs(e.payload.runId)) return;
    queueSyncEvent({ kind: "subjects", done: e.payload.done, total: e.payload.total });
  });
  useTauriEvent("canvas-auth-expired", () => {
    if (useSyncStore.getState().scraping) useSyncStore.getState().expire();
  });
  useTauriEvent<{ subject_id: number; relative_path: string; filename: string }>(
    "scrape-file-start",
    (e) => {
      const { subject_id, relative_path } = e.payload;
      if (!isPipelineFile(relative_path)) return;
      pipeline().touch(relative_path, subject_id, { download: "active" });
    },
  );
  // A started download that ended without bytes; the next sync fetches it again.
  useTauriEvent<{ subject_id: number; relative_path: string; error: string }>(
    "scrape-file-failed",
    (e) => {
      const { subject_id, relative_path, error } = e.payload;
      if (!isPipelineFile(relative_path)) return;
      pipeline().touch(relative_path, subject_id, {
        download: "error",
        error,
        errorKind: undefined,
        errorRetryable: undefined,
        errorLatching: undefined,
      });
    },
  );
  useTauriEvent<ScrapeFilesBatchPayload>("scrape-files-batch", (e) => {
    applyScrapedBatch(e.payload);
  });
  useTauriEvent<ScrapeFilePayload>(
    "scrape-file",
    async (e) => {
      const { subject_id, relative_path, size_bytes, category, canvas_id, source_url, source_created_at, source_updated_at, action } = e.payload;
      // A file the sync deleted from disk (Ed dropped it from a challenge's
      // workspace) loses its row; one that never had a row is fine.
      if (action === "removed") {
        try {
          await parseStatuses.mutate(subject_id, relative_path, async () => {
            const row = await getFileByRelativePath(relative_path);
            if (!row) return;
            await deleteFileRow(row.id);
            forgetPageSnapshots(row.id);
          });
        } catch (err) {
          addLog(`${relative_path}: its row was not removed: ${err}`, "warning").catch(() => {});
        }
        window.dispatchEvent(
          new CustomEvent<FileScraped>(FILE_SCRAPED_EVENT, { detail: { subject_id, canvas_id, relative_path } }),
        );
        return;
      }
      if (isPipelineFile(relative_path)) {
        if (action === "unchanged") {
          pipeline().confirmDownload(relative_path);
        } else if (action === "updated") {
          // New bytes: Rust purged the parse artifacts, so both stages start over.
          pipeline().touch(relative_path, subject_id, {
            download: "done",
            downloadedAt: Date.now(),
            ...STAGES_RESTARTED,
          });
        } else {
          pipeline().touch(relative_path, subject_id, {
            download: "done",
            downloadedAt: Date.now(),
          });
        }
      }
      const filename = relative_path.split("/").pop() ?? relative_path;
      const ext = filename.includes(".") ? filename.split(".").pop()! : "md";
      try {
        await parseStatuses.mutate(subject_id, relative_path, async () => {
          await upsertFile(subject_id, filename, relative_path, ext, size_bytes, category ?? undefined, canvas_id ?? undefined, source_url ?? undefined, source_created_at, source_updated_at);
          if (action === "new" || action === "updated") {
            await markFileContentChanged(subject_id, relative_path);
          }
          // Rust purged the parse artifacts; clear stale statuses and pages
          // so search never serves the old text. A spreadsheet's are replaced
          // by Rust as it converts, which may already have happened.
          if (action === "updated" && isPdfBacked(relative_path)) {
            await resetFilePipeline(subject_id, relative_path);
          }
        });
      } catch { /* ignore */ }
      window.dispatchEvent(
        new CustomEvent<FileScraped>(FILE_SCRAPED_EVENT, { detail: { subject_id, canvas_id, relative_path } }),
      );
      // Sync History ledger, only for a run started from this instance.
      const runId = useSyncStore.getState().runId;
      if (runId != null) {
        addSyncRunFile(runId, subject_id, relative_path, action ?? "new", size_bytes).catch(() => {});
      }
    },
  );
  useTauriEvent<{ level: string; course: string; message: string }>("scrape-log", (e) => {
    const { level, course, message } = e.payload;
    // The engine's `error` with a subject is that subject's failure.
    if (level === "error" && course) queueSyncEvent({ kind: "failed", course });
    const mapped = level === "error" ? "error" : level === "warning" ? "warning" : "info";
    addLog(message, mapped).catch(() => {});
  });
  useTauriEvent<{ count: number; cancelled?: boolean }>("scrape-complete", async (e) => {
    const { runId, subjects } = useSyncStore.getState();
    // Stores first: a failed DB write must not leave the run looking live.
    useSyncStore.getState().complete(e.payload.count, !!e.payload.cancelled);
    pipeline().failStalledDownloads();
    if (runId != null) {
      try {
        await finishSyncRun(runId, "completed", e.payload.count, e.payload.count);
        await addLog(`Synced ${e.payload.count} subject(s)`);
      } catch (err) {
        console.error("recording the finished sync run failed", err);
      }
    }
    // Echo360 lecture lists (metadata only) and calendar events, per subject
    // since the run started; then the other calendars. A per-subject failure
    // just logs.
    await afterScrape(runId, subjects, !!e.payload.cancelled);
  });
  useTauriEvent<string>("scrape-error", async (e) => {
    const runId = useSyncStore.getState().runId;
    useSyncStore.getState().fail(typeof e.payload === "string" ? e.payload : "Sync error");
    pipeline().failStalledDownloads();
    if (runId != null) {
      await finishSyncRun(runId, "failed", 0, 0, e.payload).catch((err) =>
        console.error("recording the failed sync run failed", err),
      );
    }
  });
}
