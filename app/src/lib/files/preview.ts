import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { loadDataDir } from "@/hooks/backend/useDataDir";
import { isWindows } from "@/lib/platform";
import { isCodeFile, isPictureFile } from "@/lib/files/fileTypes";
import { readCourseFile } from "@/lib/files/courseFiles";

/**
 * The in-app preview of a file with no library row to open as its page: what
 * a chat agent wrote under `.oculus/agents/`, a file the library has no viewer
 * for, or a skill's file (Settings → Skills and MCP). Nothing here hands a file to
 * another app; a file it cannot show gets a "No preview" state instead.
 * See docs/viewers.md, "Files without a page preview in the app".
 */

/** How a file previews: rendered markdown, a picture, a sandboxed HTML page,
 *  text in the read-only code viewer, or not at all. */
export type PreviewKind = "markdown" | "picture" | "page" | "code" | "none";

/** Plain-text formats beside `CODE_EXTS` that read as text. */
const TEXT_EXTS = ["txt", "text", "log", "csv", "tsv", "ndjson", "jsonl", "ini", "cfg", "conf", "env", "gitignore", "lock", "diff", "patch", "svg", "html", "htm", "vtt", "srt"];

const ext = (name: string) => {
  const i = name.lastIndexOf(".");
  return i === -1 ? "" : name.slice(i + 1).toLowerCase();
};

export const isMarkdownName = (name: string) => ["md", "markdown", "mdx"].includes(ext(name));
export const isPageName = (name: string) => ["html", "htm"].includes(ext(name));

/** True when `name` can be shown as text (its source, for SVG and HTML). */
export const isTextName = (name: string) => isMarkdownName(name) || isCodeFile(name) || TEXT_EXTS.includes(ext(name));

export function previewKind(name: string): PreviewKind {
  if (isMarkdownName(name)) return "markdown";
  if (isPictureFile(name)) return "picture";
  if (isPageName(name)) return "page";
  if (isCodeFile(name) || TEXT_EXTS.includes(ext(name))) return "code";
  return "none";
}

/** Where a previewed file is read from: the data dir (a data-dir-relative
 *  path, read under its guard, pictures and pages through the asset
 *  protocol), or an installed skill (an absolute path `harness_skill_read`
 *  accepts only inside a skill's folder; text only). */
export type PreviewSource = { kind: "library"; path: string } | { kind: "skill"; path: string };

export function readPreviewText(source: PreviewSource): Promise<string> {
  return source.kind === "library"
    ? readCourseFile(source.path)
    : invoke<string>("harness_skill_read", { path: source.path });
}

export { filePreviewPath } from "@/lib/files/labels";

/** The one way out of the app a preview offers: the file selected in the
 *  system's file manager, never opened in another app. */
export const REVEAL_LABEL = isWindows ? "Show in Explorer" : "Show in Finder";

export async function revealPreview(source: PreviewSource): Promise<void> {
  if (source.kind === "skill") return revealItemInDir(source.path);
  const dataDir = await loadDataDir();
  if (!dataDir) throw new Error("The library folder isn't known yet.");
  return revealItemInDir(`${dataDir}/${source.path}`);
}
