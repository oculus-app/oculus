import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { loadDataDir } from "@/hooks/backend/useDataDir";
import { isWindows } from "@/lib/platform";
import { readCourseFile } from "@/lib/files/courseFiles";
import { fileKindOf, type ViewerId } from "@/lib/files/kinds";

/**
 * A file read by its path rather than its row: what `FilePreview` draws on
 * `/preview?path=` and inside a file's page, and from a skill's folder
 * (Settings → Skills and MCP). Nothing here hands a file to another app; a
 * file it cannot show gets the no-viewer page, whose button alone does that.
 * See docs/viewers.md, "Every file opens in the app".
 */

/** Where a previewed file is read from: the data dir (a data-dir-relative
 *  path, read under its guard, pictures and pages through the asset
 *  protocol), or an installed skill (an absolute path `harness_skill_read`
 *  accepts only inside a skill's folder; text only). */
export type PreviewSource = { kind: "library"; path: string } | { kind: "skill"; path: string };

/** What `FilePreview` draws for a file by its path: the table's viewer, `ask`
 *  for an extension no kind claims (`file_view` says whether it reads as
 *  text), `none` for the no-viewer page. A skill's file is read as text
 *  only, so a page or an SVG shows its source and anything binary has none. */
export type PreviewViewer = Exclude<ViewerId, "drawing"> | "ask" | "none";

export function previewViewer(name: string, from: PreviewSource["kind"] = "library"): PreviewViewer {
  const kind = fileKindOf(name);
  if (from === "skill") {
    if (kind.viewer === "markdown" || kind.viewer === "code" || kind.viewer === "text") return kind.viewer;
    return kind.source ? "code" : "none";
  }
  if (kind.viewer === "drawing") return "none";
  if (kind.viewer) return kind.viewer;
  return kind.id === "unknown" ? "ask" : "none";
}

/** Whether a file shows as itself and as its source, with Preview/Source
 *  between them: a web page, and a picture whose bytes are text (an SVG). */
export function hasFaces(name: string, source: PreviewSource): boolean {
  const kind = fileKindOf(name);
  return source.kind === "library" && (kind.viewer === "page" || (kind.viewer === "picture" && kind.source));
}

export function readPreviewText(source: PreviewSource): Promise<string> {
  return source.kind === "library"
    ? readCourseFile(source.path)
    : invoke<string>("harness_skill_read", { path: source.path });
}

export { filePreviewPath } from "@/lib/files/labels";

/** The file selected in the system's file manager, never opened in another
 *  app: every preview offers it. */
export const REVEAL_LABEL = isWindows ? "Show in Explorer" : "Show in Finder";

export async function revealPreview(source: PreviewSource): Promise<void> {
  if (source.kind === "skill") return revealItemInDir(source.path);
  const dataDir = await loadDataDir();
  if (!dataDir) throw new Error("The library folder isn't known yet.");
  return revealItemInDir(`${dataDir}/${source.path}`);
}
