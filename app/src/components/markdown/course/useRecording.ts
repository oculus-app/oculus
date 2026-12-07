/**
 * The lecture row behind a recording folder, for a reply's clip figures and
 * lecture chips. One query per folder, shared by every figure and chip that
 * names it and kept for the session, so a row scrolled back into view, or a
 * second reply naming the same lecture, draws at once. Every folder asked
 * for is read again when a lecture changes (`LECTURES_CHANGED_EVENT`, a
 * sync's or a player's) or a download lands (`LECTURE_DOWNLOADED_EVENT`).
 */
import { useSyncExternalStore } from "react";
import { getLectureByFolder, type Lecture } from "@/lib/db";
import { LECTURES_CHANGED_EVENT } from "@/lib/lectures/download";
import { LECTURE_DOWNLOADED_EVENT } from "@/stores/lectures/lectureDownloadStore";

/** Folder (lower-cased: `folder_rel` compares ignoring case) → its row, or
 *  null when no lecture has it. A folder missing from the map is unknown. */
const rows = new Map<string, Lecture | null>();
const reading = new Map<string, number>();
const listeners = new Set<() => void>();
let seq = 0;

const keyOf = (folder: string) => folder.toLowerCase();

function notify() {
  for (const fn of listeners) fn();
}

/** Read `folder`'s row; a newer read of the same folder wins. A failed read
 *  counts as no lecture, so the reference keeps its chip. */
function read(folder: string) {
  const key = keyOf(folder);
  const n = ++seq;
  reading.set(key, n);
  getLectureByFolder(folder)
    .catch((e) => {
      console.error("lecture lookup failed", folder, e);
      return null;
    })
    .then((row) => {
      if (reading.get(key) !== n) return;
      reading.delete(key);
      rows.set(key, row);
      notify();
    });
}

const folders = new Map<string, string>();

function refreshAll() {
  for (const folder of folders.values()) read(folder);
}

/** Calls `fn` whenever a row changes; while anything listens, the two
 *  events re-read every folder asked for. */
export function subscribeRecordings(fn: () => void): () => void {
  if (!listeners.size) {
    window.addEventListener(LECTURES_CHANGED_EVENT, refreshAll);
    window.addEventListener(LECTURE_DOWNLOADED_EVENT, refreshAll);
  }
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size) return;
    window.removeEventListener(LECTURES_CHANGED_EVENT, refreshAll);
    window.removeEventListener(LECTURE_DOWNLOADED_EVENT, refreshAll);
  };
}

/** `folder`'s row as known now: undefined while unknown, which also starts
 *  the read. */
export function recordingRow(folder: string): Lecture | null | undefined {
  const key = keyOf(folder);
  if (rows.has(key)) return rows.get(key);
  if (!folders.has(key)) {
    folders.set(key, folder);
    read(folder);
  }
  return undefined;
}

const noFolder = () => undefined;
const noSubscribe = () => () => {};

/**
 * The lecture whose recording folder is `folder`: undefined until the first
 * read answers, then the row, or null when no lecture has that folder. A
 * null `folder` is always undefined and reads nothing.
 */
export function useRecording(folder: string | null): Lecture | null | undefined {
  const snapshot = folder ? () => recordingRow(folder) : noFolder;
  return useSyncExternalStore(folder ? subscribeRecordings : noSubscribe, snapshot, snapshot);
}

/** Forget every row, for tests. */
export function resetRecordings() {
  rows.clear();
  reading.clear();
  folders.clear();
}

/** The file the lecture player would play for `lecture`: the stream its
 *  `mainSource` preference names while that one is on disk, else the one
 *  that is (`LecturePlayer`'s `mainSource`). Null with no video on disk. */
export function clipVideoPath(lecture: Lecture, preferred: 1 | 2): string | null {
  const byPref = preferred === 2 ? lecture.video2_path : lecture.video_path;
  return byPref ?? lecture.video_path ?? lecture.video2_path;
}
