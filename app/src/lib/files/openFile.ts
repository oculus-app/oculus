import { useTabStore } from "@/stores/shell/tabStore";
import { navigateActive, openBeside, openLink } from "@/lib/shell/tabRouters";
import { openLectureAt } from "@/lib/lectures/openAt";
import { isPdfBacked, isSheetFile, parsedMdRelPath, parsedMdSource } from "@/lib/files/fileTypes";
import { fileKindOf } from "@/lib/files/kinds";
import { getFileByRelativePath, getLectureByFolder, markFileAccessed, type DbFile } from "@/lib/db";
import { isWebUrl } from "@/lib/browser";
import { libraryLinkTarget } from "@/lib/files/libraryLinks";
import { readCourseFile } from "@/lib/files/courseFiles";
import { lecturePagePath } from "@/lib/lectures";
import { citedPage, fullCitation, quoteFromLines, type Citation } from "@/lib/citations";
import { recordingOf } from "@/lib/files/libraryLayout";
import { resolveMoved } from "@/lib/files/pathMoves";
import { filePagePath, filePreviewPath } from "./labels";
export { filePagePath, fileTitle, folderTitle } from "./labels";

/** Fired after a file's last_accessed_at is stamped, so open lists refresh. */
export const FILE_ACCESSED_EVENT = "oculus:file-accessed";

export function recordFileAccess(file: Pick<DbFile, "id"> & Partial<Pick<DbFile, "subject_id">>): void {
  markFileAccessed(file.id)
    .then(() => window.dispatchEvent(new CustomEvent(FILE_ACCESSED_EVENT, {
      detail: { subjectId: file.subject_id },
    })))
    .catch(console.error);
}

/** A spot in the file a citation points at: a PDF page (and the passage to
 *  highlight on it, or the parse's blocks on it to box), or for markdown just
 *  the passage. `seq` is fresh per click, so citing the same spot again
 *  re-jumps. Rides in the file page's router state (`{ locate }`), not its
 *  URL: quotes are long. */
export interface FileLocate {
  page?: number;
  quote?: string;
  /** Indices into the page's `.pages.json` blocks (`PdfBlock`). */
  blocks?: number[];
  seq: number;
}

/** The `locate` a file page was opened at, if its router state holds one. */
export function routeLocate(state: unknown): FileLocate | undefined {
  const l = (state as { locate?: Partial<Record<keyof FileLocate, unknown>> } | null)?.locate;
  if (!l || typeof l !== "object" || typeof l.seq !== "number") return undefined;
  return {
    page: typeof l.page === "number" ? l.page : undefined,
    quote: typeof l.quote === "string" ? l.quote : undefined,
    blocks:
      Array.isArray(l.blocks) && l.blocks.every((b) => Number.isInteger(b)) ? (l.blocks as number[]) : undefined,
    seq: l.seq,
  };
}

/** Opens a PDF's page with its parse details showing: a file row's failed
 *  parse icon. The value is fresh per click, so a second click re-opens them. */
export function openFileParseDetails(file: DbFile): void {
  recordFileAccess(file);
  openBeside(filePagePath(file.subject_id, file.relative_path), { parseDetails: Date.now() });
}

/** The `parseDetails` a file page was opened with, if any. */
export function routeParseDetails(state: unknown): number | undefined {
  const v = (state as { parseDetails?: unknown } | null)?.parseDetails;
  return typeof v === "number" ? v : undefined;
}

/** Where the one rule sends `path` once its row is known: a file with a row
 *  to its page, whatever its kind; one with none (an agent's output, a file
 *  dropped in before Drive reconciles) to `/preview?path=`. */
export function fileHref(path: string, row: Pick<DbFile, "subject_id"> | null): string {
  return row ? filePagePath(row.subject_id, path) : filePreviewPath(path);
}

/** Opens `path` beside the page, with `newTab` in a tab (⌘-click is the
 *  same rule as a click), or with `here` in the focused pane (Home, which
 *  opens nothing beside itself), at `locate`. A row records the access. */
export function openKnown(
  path: string,
  row: Pick<DbFile, "id" | "subject_id"> | null,
  { locate, newTab = false, here = false }: { locate?: FileLocate; newTab?: boolean; here?: boolean } = {},
): void {
  if (row) recordFileAccess(row);
  const href = fileHref(path, row);
  const state = locate ? { locate } : undefined;
  if (newTab) useTabStore.getState().addTab(href, state);
  else if (here) navigateActive(href, state);
  else openBeside(href, state);
}

/** How any list row with a row in hand opens a file: its page, beside the
 *  page, at `locate` if given. */
export function openFileSmart(file: DbFile, locate?: FileLocate): void {
  openKnown(file.relative_path, file, { locate });
}

/** A row's `data-tab-href` (`lib/shell/newTabClicks.ts`): its page, as a
 *  click opens it. */
export function filePageHref(file: DbFile): string {
  return fileHref(file.relative_path, file);
}

/** A full-shape library path (`citations/index.ts`) without its location: what a
 *  tool row or image needs. Shape-only, so rendering costs no queries. */
export function libraryPath(raw: string | null | undefined): string | null {
  return fullCitation(raw)?.path ?? null;
}

export { pathFile } from "@/lib/files/pathCategory";

export { splitLibraryPaths, type TextPart } from "@/lib/files/libraryPaths";

/**
 * Opens any data-dir path in the app (`docs/viewers.md`, "Every file opens
 * in the app"): a path in a lecture's recording folder opens the lecture; a
 * file with a row its page, after following a library move and a parsed
 * `.md` back to its PDF (`parsedMdSource`); any other its `/preview`. Beside
 * the page, or with `newTab` in a tab. `locate` rides in router state, so a
 * cited page of an agent's PDF lands on that page too.
 */
export function openPath(path: string, { locate, newTab = false }: { locate?: FileLocate; newTab?: boolean } = {}): void {
  openAsync({ path }, newTab, locate).catch(console.error);
}

/** Opens a file the agent named; see `openPath`. */
export function openLibraryPath(path: string, newTab = false): void {
  openPath(path, { newTab });
}

/** A link in a note: a library file (the same resolution `FileViewer` uses)
 *  or library path opens in the side panel, a web URL in the in-app browser. */
export function openNoteLink(href: string, files: DbFile[]): void {
  const target = libraryLinkTarget(href, files);
  if (target) {
    openFileSmart(target);
    return;
  }
  const lib = libraryPath(href);
  if (lib) {
    openLibraryPath(lib);
    return;
  }
  const url = /^www\./i.test(href) ? `https://${href}` : href;
  if (isWebUrl(url)) void openLink(url);
}

let locateSeq = 0;

/** Opens a citation by `openPath`'s rule, at the spot it cites
 *  (`citationLocate`). Pictures under `.oculus/agents/` are the caller's to
 *  show on a plain click (the lightbox in `components/markdown/Citation.tsx`). */
export function openCitation(cite: Citation, newTab = false): void {
  openAsync(cite, newTab).catch(console.error);
}

async function openAsync(cited: Citation, newTab: boolean, given?: FileLocate): Promise<void> {
  const cite = { ...cited, path: await currentPath(cited.path) };
  const folder = recordingOf(cite.path);
  const lecture = folder ? await getLectureByFolder(folder) : null;
  if (lecture) {
    if (cite.at != null) openLectureAt({ lecture, from: cite.at, to: cite.until, newTab });
    else if (newTab) useTabStore.getState().addTab(lecturePagePath(lecture));
    else openBeside(lecturePagePath(lecture));
    return;
  }
  const file = folder ? null : await resolveLibraryFile(cite.path);
  const locate = given ?? (file ? await citationLocate(cite, file) : rowlessLocate(cite));
  if (file) openKnown(file.relative_path, file, { locate, newTab });
  else openKnown(cite.path, null, { locate, newTab });
}

/** Where in a file with no row a citation points: a page of its PDF. */
function rowlessLocate(cite: Citation): FileLocate | undefined {
  return cite.page && fileKindOf(cite.path).parse === "pdf" ? { page: cite.page, seq: ++locateSeq } : undefined;
}

/** A path as it is now: one the library holds as written, or else where the
 *  library move put it (`path_moves`), for a citation written before it. */
async function currentPath(path: string): Promise<string> {
  if (recordingOf(path) || (await getFileByRelativePath(path))) return path;
  return (await resolveMoved(path).catch(() => null)) ?? path;
}

/** Where in `file` the citation points. A line of a parsed `.md` becomes its
 *  PDF page, the line's text and the parse blocks it covers; a `#page=` on
 *  anything PDF-backed is just the page; a line of a plain markdown file, or
 *  of a spreadsheet's text, is just its text. */
async function citationLocate(cite: Citation, file: DbFile): Promise<FileLocate | undefined> {
  const seq = ++locateSeq;
  const pdf = isPdfBacked(file.filename);
  if (pdf && cite.line && cite.path === parsedMdRelPath(file)) {
    const hit = await citedPage(cite.path, cite.line);
    if (hit)
      return {
        page: hit.page,
        quote: hit.quote || undefined,
        blocks: hit.blocks.length ? hit.blocks : undefined,
        seq,
      };
  }
  if (pdf && cite.page) return { page: cite.page, seq };
  const textPath = isSheetFile(file.filename) ? parsedMdRelPath(file) : file.relative_path;
  if (!pdf && cite.line && textPath && fileKindOf(textPath).viewer === "markdown") {
    const text = await readCourseFile(textPath).catch(() => "");
    const quote = quoteFromLines(text.split("\n"), cite.line);
    if (quote) return { quote, seq };
  }
  return undefined;
}

/** The row behind a library path, falling back to the PDF/Office source of
 *  a parsed `.md` the agent read (`parsedMdSource`). */
async function resolveLibraryFile(path: string): Promise<DbFile | null> {
  const direct = await getFileByRelativePath(path);
  if (direct) return direct;
  const source = parsedMdSource(path);
  return source ? getFileByRelativePath(source) : null;
}
