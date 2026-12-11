import { invoke } from "@tauri-apps/api/core";

import type { SelectionKind } from "./scope";
import type { ModelMode } from "./modes";

/** Rust's handle on one translation, for `translate_cancel`. Random, not
 *  counted, so a reloaded webview never reuses one still running. */
export const newRequestId = () => Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);

export interface TranslateRequest {
  text: string;
  kind: SelectionKind;
  mode: ModelMode;
  /** Language names, as the model is told them. */
  target: string;
  learning: string;
}

/** One reply, or a rejection saying why not. No timeout: closing the window
 *  cancels. */
export function translateSelection(requestId: number, req: TranslateRequest): Promise<string> {
  return invoke<string>("translate_selection", { requestId, ...req });
}

export function cancelTranslation(requestId: number): void {
  void invoke("translate_cancel", { requestId }).catch(() => {});
}
