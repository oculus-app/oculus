import { convertFileSrc, invoke } from "@tauri-apps/api/core";

import type { SourceNum } from "@/lib/db";

export interface MomentFrame {
  source: SourceNum;
  /** Relative to `.oculus/agents/`, the thread's cwd. */
  path: string;
}

/**
 * One JPEG per *downloaded* stream at file second `seconds`, for a dock message — every
 * source, not just the visible one, since either may carry the teaching.
 * Returns `.oculus/agents/`-relative paths for the agent, not the webview.
 */
export function lectureGrabFrames(lectureId: string, seconds: number): Promise<MomentFrame[]> {
  return invoke<MomentFrame[]>("lecture_grab_frames", {
    lectureId,
    seconds: Math.max(0, Math.floor(seconds)),
  });
}

/**
 * One JPEG poster frame at lecture second `seconds`, returned as an
 * asset-protocol URL for `<img src>`, or `null` while the lecture is not
 * downloaded.
 */
export async function lectureClipPoster(
  lectureId: string,
  seconds: number,
): Promise<string | null> {
  const path = await invoke<string | null>("lecture_clip_poster", {
    lectureId,
    seconds: Math.max(0, Math.floor(seconds)),
  });
  return path ? convertFileSrc(path) : null;
}
