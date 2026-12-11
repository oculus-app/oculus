import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { clearLectureVideoPath, type Lecture, type SourceNum } from "@/lib/db";
import type { DlProgress } from "@/lib/lectures";
import { DOWNLOAD_OFF } from "@/stores/lectures/embedDownloadStore";

/**
 * Global because a download outlives the player that started it. Keyed by
 * media id *and* source: the two streams download independently.
 */
export const dlKey = (id: string, source: SourceNum = 1) => `${id}:${source}`;

interface LectureDownloadsState {
  /** `dlKey` -> live progress; cleared shortly after complete/error. */
  progress: Record<string, DlProgress>;
  /** `dlKey` -> true from the download call until it settles. */
  active: Record<string, boolean>;
  /** `dlKey` -> why its last download failed, until the next one starts. A
   *  cancel is not a failure. */
  failed: Record<string, string>;
}

export const useLectureDownloads = create<LectureDownloadsState>(() => ({
  progress: {},
  active: {},
  failed: {},
}));

/** Why a lecture whose Echo360 copyright settings set `restrictDownload` has
 *  no download: `echo360_download_video` refuses it with the same words
 *  (`restricted_error` in `app/src-tauri/src/lectures/commands.rs`). */
export const LECTURE_DOWNLOAD_OFF =
  `${DOWNLOAD_OFF}: the university's Echo360 copyright settings restrict downloading this recording. Watch it on Echo360 instead.`;

/** Fired (detail: lecture id) after the video/transcript paths hit the DB. */
export const LECTURE_DOWNLOADED_EVENT = "oculus:lecture-downloaded";

function setFailed(key: string, reason: string | null) {
  useLectureDownloads.setState((s) => {
    if (reason == null && !(key in s.failed)) return s;
    const failed = { ...s.failed };
    if (reason == null) delete failed[key];
    else failed[key] = reason;
    return { failed };
  });
}

function setActive(key: string, on: boolean) {
  useLectureDownloads.setState((s) => {
    const active = { ...s.active };
    if (on) active[key] = true;
    else delete active[key];
    return { active };
  });
}

/**
 * Download one of a lecture's streams, and on the first one its transcript
 * alongside (a transcript failure is silent — not every lecture has one). The
 * camera stream shares the lecture's transcript, so source 2 never fetches it.
 * No-op if that source is already running. Throws on video download failure,
 * and keeps the reason in the store's `failed` for every view of the lecture;
 * throws `LECTURE_DOWNLOAD_OFF`, before any request, for a restricted one.
 */
export async function downloadLecture(
  lecture: Lecture,
  source: SourceNum = 1,
): Promise<void> {
  if (lecture.restrict_download) throw LECTURE_DOWNLOAD_OFF;
  const key = dlKey(lecture.id, source);
  if (useLectureDownloads.getState().active[key]) return;
  setActive(key, true);
  setFailed(key, null);
  try {
    // Records the file on the row itself, then queues the background cut.
    await invoke<string>("echo360_download_video", {
      mediaId: lecture.id,
      lessonId: lecture.lesson_id,
      canvasCourseId: lecture.subject_id,
      source,
    });

    if (source === 1 && !lecture.transcript_path) {
      try {
        // Saved in lecture time and recorded on the row by the command.
        await invoke<string>("echo360_download_transcript", {
          lessonId: lecture.lesson_id,
          mediaId: lecture.id,
          canvasCourseId: lecture.subject_id,
        });
      } catch {
        /* no transcript published for this lecture */
      }
    }

    window.dispatchEvent(
      new CustomEvent(LECTURE_DOWNLOADED_EVENT, { detail: lecture.id }),
    );
  } catch (e) {
    if (!wasCancelled(e)) setFailed(key, String(e));
    throw e;
  } finally {
    setActive(key, false);
  }
}

/** Phases that mean the download is over, however it ended. */
const SETTLED = ["complete", "error", "cancelled"];

/** True while `id`'s given source is mid-download (read via the store hook). */
export function isDownloading(
  s: LectureDownloadsState,
  id: string,
  source: SourceNum = 1,
): boolean {
  const key = dlKey(id, source);
  const p = s.progress[key];
  return !!s.active[key] || (p != null && !SETTLED.includes(p.phase));
}

/**
 * Ask Rust to stop an in-flight download; `downloadLecture` then throws
 * `cancelled` (see `wasCancelled`). False when nothing was running.
 */
export async function cancelLectureDownload(
  id: string,
  source: SourceNum = 1,
): Promise<boolean> {
  return invoke<boolean>("echo360_cancel_download", { mediaId: id, source });
}

/** True when a rejected `downloadLecture` was cancelled rather than broken. */
export function wasCancelled(e: unknown): boolean {
  return String(e).includes("cancelled");
}

/**
 * Delete a lecture's downloaded video (both streams when `source` is null) and
 * forget its path; the transcript and chapters are kept. Resolves to bytes freed.
 */
export async function deleteLectureVideo(
  id: string,
  source: SourceNum | null = null,
): Promise<number> {
  const freed = await invoke<number>("echo360_delete_video", {
    mediaId: id,
    source,
  });
  await clearLectureVideoPath(id, source);
  window.dispatchEvent(new CustomEvent(LECTURE_DOWNLOADED_EVENT, { detail: id }));
  return freed;
}

/** Subscribe the store to backend progress events. Mount once at the app root. */
export function watchLectureDownloads(): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;
  const unsub = listen<DlProgress>("lecture-download-progress", (e) => {
    if (disposed) return;
    const p = e.payload;
    const key = dlKey(p.mediaId, p.source);
    clearTimeout(timers.get(key));
    timers.delete(key);
    useLectureDownloads.setState((s) => ({ progress: { ...s.progress, [key]: p } }));
    if (SETTLED.includes(p.phase)) {
      timers.set(key, setTimeout(() => {
        timers.delete(key);
        useLectureDownloads.setState((s) => {
          if (s.progress[key] !== p) return s;
          const progress = { ...s.progress };
          delete progress[key];
          return { progress };
        });
      }, 2000));
    }
  });
  return () => {
    disposed = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    unsub.then((f) => f()).catch(() => {});
  };
}
