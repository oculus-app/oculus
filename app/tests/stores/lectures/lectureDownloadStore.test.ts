import { expect, mock, test } from "bun:test";
import * as tauriCore from "@tauri-apps/api/core";
import * as tauriEvent from "@tauri-apps/api/event";
import type { EventCallback } from "@tauri-apps/api/event";
import type { Lecture } from "@/lib/db";
import type { DlProgress } from "@/lib/lectures";

const invoked: string[] = [];
const realInvoke = tauriCore.invoke;
// Records each command and passes it on, so files after this one see the
// real module's behaviour: a module mock lasts the whole run.
mock.module("@tauri-apps/api/core", () => ({
  ...tauriCore,
  invoke: (cmd: string, args?: Record<string, unknown>) => {
    invoked.push(cmd);
    return realInvoke(cmd, args);
  },
}));

let callback: EventCallback<DlProgress>;
let unlistened = false;
mock.module("@tauri-apps/api/event", () => ({
  ...tauriEvent,
  listen: async (_name: string, fn: EventCallback<DlProgress>) => {
    callback = fn;
    return () => { unlistened = true; };
  },
}));

const { dlKey, downloadLecture, LECTURE_DOWNLOAD_OFF, useLectureDownloads, watchLectureDownloads } =
  await import("@/stores/lectures/lectureDownloadStore");
const progress = (source: 1 | 2, phase: DlProgress["phase"]) => ({
  mediaId: "recording", source, phase, percent: phase === "complete" ? 100 : 10,
}) as DlProgress;
const emit = (payload: DlProgress) => callback({ event: "lecture-download-progress", id: 1, payload });

test("completion cleanup cannot erase a retry or keep running after the watcher is disposed", async () => {
  useLectureDownloads.setState({ progress: {}, active: {} });
  const off = watchLectureDownloads();
  await Promise.resolve();
  try {
    emit(progress(1, "complete"));
    const retry = progress(1, "downloading");
    emit(retry);
    const settled = progress(2, "complete");
    emit(settled);
    off();
    await Promise.resolve();
    expect(unlistened).toBe(true);
    emit(progress(1, "error"));
    expect(useLectureDownloads.getState().progress[dlKey("recording", 1)]).toBe(retry);
    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect(useLectureDownloads.getState().progress[dlKey("recording", 1)]).toBe(retry);
    expect(useLectureDownloads.getState().progress[dlKey("recording", 2)]).toBe(settled);
  } finally {
    off();
    useLectureDownloads.setState({ progress: {}, active: {} });
  }
});

test("a lecture Echo360 restricts is refused with the reason before any request", async () => {
  invoked.length = 0;
  const lecture = { id: "restricted", restrict_download: 1 } as Lecture;
  await expect(downloadLecture(lecture)).rejects.toBe(LECTURE_DOWNLOAD_OFF);
  expect(LECTURE_DOWNLOAD_OFF).toStartWith("Download is turned off for this video");
  expect(invoked).toEqual([]);
  expect(useLectureDownloads.getState().active[dlKey("restricted", 1)]).toBeUndefined();
});
