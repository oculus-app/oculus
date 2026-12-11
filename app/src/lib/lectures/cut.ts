import { invoke } from "@tauri-apps/api/core";

/** Tauri event from `spans::auto::CUT_EVENT`: a queued cut started or ended. */
export const LECTURE_CUT_EVENT = "lecture-cut";

/** Mirrors `CutEvent` in `app/src-tauri/src/lectures/spans/auto.rs`. */
export interface LectureCutEvent {
  lectureId: string;
  /** `running`, then `ready`, `error` or `skipped` (no video, or cut already). */
  status: "running" | "ready" | "error" | "skipped";
  /** Lectures still to cut, this one included while it runs. */
  queued: number;
}

/** Mirrors `CutState` in `app/src-tauri/src/lectures/spans/commands.rs`. */
export interface LectureCutState {
  /** Downloaded lectures never cut, their file still on disk. */
  uncut: number;
  /** Cutting now or waiting to. */
  queued: number;
}

/** Reads the database and the disk; decodes and sends nothing. */
export function getLectureCutState(): Promise<LectureCutState> {
  return invoke<LectureCutState>("lecture_cut_state");
}

/** Queue every downloaded lecture that was never cut (local, free; it
 *  embeds nothing). Returns how many were queued. */
export function cutUncutLectures(): Promise<number> {
  return invoke<number>("lecture_cut_uncut");
}

/** Cut one lecture again after its cut failed. */
export function retryLectureCut(lectureId: string): Promise<void> {
  return invoke("lecture_cut_retry", { lectureId });
}
