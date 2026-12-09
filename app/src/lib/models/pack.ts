// A local model downloaded on request as a pack of pinned files
// (`app/src-tauri/src/runtime/onnx/pack/`), as S1-mini's dictation cleanup is.

/** Mirrors `onnx::Status`. */
export type PackState = "missing" | "downloading" | "present";

/** Mirrors `download_events::Progress`; throttled to about one every 150 ms. */
export interface PackProgress {
  phase: "downloading" | "complete" | "cancelled" | "error";
  received: number;
  total: number;
  /** Only on `error`. */
  error?: string;
}
