import { parsedMdSource } from "@/lib/files/fileTypes";
import { isCitedName } from "@/lib/files/kinds";
import { COURSE_DIR, COURSES_DIR, FILES_DIR, SYNCED_DIR_NAMES, inFolder, isCoursePath } from "@/lib/files/libraryLayout";
import { AGENTS_DIR, AGENTS_PATTERN, namesOldStateFolder, stateRel } from "@/lib/files/statePaths";

/** 1-based, inclusive. */
export interface LineRange {
  from: number;
  to: number;
}

/** Where in the file a citation points. A page is 1-based, in the PDF. */
export interface CiteLocation {
  line?: LineRange;
  page?: number;
  at?: number;
  until?: number;
}

/** A citation whose file is known: `path` is data-dir-relative and where the
 *  file is, under `courses/`, `.oculus/agents/` or a folder of the student's
 *  own at the data dir's top. */
export interface Citation extends CiteLocation {
  path: string;
}

/** A parsed spelling: a full `path`, or a `tail` (course-relative path or
 *  bare filename) that `resolveCitation` must look up. */
export type CitationShape =
  | ({ kind: "path"; path: string } & CiteLocation)
  | ({ kind: "tail"; tail: string } & CiteLocation);

/** `:97`, `:97-120`, `:L97`, `:L97-L120`, `#L97`, `#L97-L120`, `#L97-120`,
 *  `#page=12`, or a lecture moment or range `#t=723` / `#t=723-810`. */
const SUFFIX = /(?::L?(\d+)(?:-L?(\d+))?|#L(\d+)(?:-L?(\d+))?|#page=(\d+)|#t=(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?)$/;

/** The folders a citation may name, data-dir-relative: a course, or the
 *  agents' workspace in either spelling (`lib/files/statePaths.ts`). */
export const ROOTS = `(?:${COURSES_DIR}|${AGENTS_PATTERN})`;

/** From the filesystem root, cut at the data dir (`IDENTIFIER` in
 *  `app/src-tauri/src/library/paths/mod.rs`); any `/…/courses/…` also counts, but
 *  `agents/` is a common name elsewhere. May hold spaces
 *  ("Application Support"), so `COMMAND` keeps a command a command. */
const ABSOLUTE = new RegExp(`^\\/.*?\\/com\\.tchan\\.oculus\\/(${ROOTS}\\/.+)$`);
const ABSOLUTE_COURSES = /^\/.*?\/(courses\/.+)$/;
/** The student's own at the data dir's top, cut the same way: any first
 *  segment that is not a dot-name (the app's). */
const ABSOLUTE_TOP = /^\/.*?\/com\.tchan\.oculus\/([^./][^/]*(?:\/.+)?)$/;
const COMMAND = /\s[-/]|[|&;<>$`*]/;

/** The steps up a path may open with: `../../` reaches the data dir from
 *  `.oculus/agents/`, where every thread runs; older chats spell it `../`,
 *  from `agents/`. */
const UP = /^(?:\.\.\/){1,2}/;

/** Data-dir-relative, or up from the agents' cwd onto a root. */
const RELATIVE = new RegExp(`^(?:\\.\\.\\/){0,2}(${ROOTS}\\/.+)$`);

/** Up from the agents' cwd to the data dir's top, onto a student's own
 *  folder or file there. Exactly two steps: one reaches the state folder. */
const UP_TOP = /^\.\.\/\.\.\/([^./][^/]*(?:\/.+)?)$/;

/** Relative to the agent's cwd (`.oculus/agents/`). */
const AGENT_CWD = /^(?:\.\/(.+)|((?:attachments|outputs)\/.+))$/;

/** A data-dir-relative path at the top as a composer mention spells it: a
 *  student's folder or file, never a dot-name or the cwd's own folders, and
 *  nothing that reads as code. It must also hold a `/` or end in a document's
 *  extension (`bareName`), so a backticked word stays a word. */
const TOP_LEVEL = /^(?!(?:attachments|outputs)\/)[^./\s()[\]{}<>'"=;,][^\s()[\]{}<>'"=;,]*$/;

/** A course-relative path into one of the synced folders
 *  (`Course/Files/…`), ending in an extension. */
const COURSE_RELATIVE = new RegExp(
  `^${COURSE_DIR}\\/(?:${SYNCED_DIR_NAMES.join("|")})\\/\\S+\\.[A-Za-z0-9]+$`,
);

/** A bare filename of a kind an agent cites (`isCitedName`: a document,
 *  text or a picture), or such a file in folders (a student's at the data
 *  dir's top, `Receipts/march.pdf`), looked up against the library's rows:
 *  code paths stay code. */
const BARE = /^[^\s/\\:]+\.[A-Za-z0-9]+$/;
const FOLDERED = /^[^\s./\\:][^\s\\:]*\/[^\s/\\:]+\.[A-Za-z0-9]+$/;
const bareName = (s: string) => BARE.test(s) && isCitedName(s);
const folderedName = (s: string) => FOLDERED.test(s) && isCitedName(s);

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** A page named in a link's text, for an href that carries none. */
const TEXT_PAGE = /\b(?:pdf\s+)?(?:page|p\.)\s*(\d+)\b/i;

/** micromark percent-encodes link destinations ("Application%20Support").
 *  `decodeURI`, not `decodeURIComponent`: an encoded `%2F` is not a separator. */
function decodePath(raw: string): string {
  if (!raw.includes("%")) return raw;
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

/** A location fragment, and a query after a file extension (a cache-buster).
 *  Any other `#` or `?` is part of the file name. */
const HREF_HASH = /#(?:L\d+(?:-L?\d+)?|page=\d+|t=\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?)$/;
const HREF_QUERY = /\.[A-Za-z0-9]+(\?[^#?/]*)$/;

/** Split a markdown destination before decoding its filesystem path. */
export function splitLibraryHref(raw: string) {
  const h = HREF_HASH.exec(raw);
  const hash = h ? h[0] : "";
  const beforeHash = h ? raw.slice(0, h.index) : raw;
  const query = HREF_QUERY.exec(beforeHash)?.[1] ?? "";
  return { path: beforeHash.slice(0, beforeHash.length - query.length), query, hash };
}

function location(m: RegExpExecArray | null): CiteLocation {
  if (!m) return {};
  if (m[6]) {
    const at = Number(m[6]);
    const until = m[7] ? Number(m[7]) : undefined;
    return until != null && until > at ? { at, until } : { at };
  }
  if (m[5]) return { page: Number(m[5]) };
  const from = Number(m[1] ?? m[3]);
  const to = Number(m[2] ?? m[4] ?? from);
  return { line: { from, to: Math.max(from, to) } };
}

/**
 * The citation a string spells, or null. `linkText` is a link's visible text,
 * read for a page only when the href has no location. `tails` off keeps to
 * full paths (for callers that cannot wait on a lookup). `topLevel` reads a
 * plain relative path as data-dir-relative, as a composer mention spells a
 * student's file at the top; elsewhere such a path is a tail.
 */
export function parseCitation(
  raw: string | null | undefined,
  { linkText, tails = true, topLevel = false }: { linkText?: string; tails?: boolean; topLevel?: boolean } = {},
): CitationShape | null {
  if (!raw) return null;
  const { path, hash } = splitLibraryHref(raw.trim());
  let s = decodePath(path);
  if (s.startsWith("file:///")) s = s.slice("file://".length);
  const suffix = SUFFIX.exec(hash || s);
  const loc = location(hash && suffix?.index !== 0 ? null : suffix);
  if (!hash && suffix) s = s.slice(0, suffix.index);
  if (!s || s.startsWith("//") || SCHEME.test(s)) return null;
  if (!loc.page && !loc.line && linkText) {
    const p = TEXT_PAGE.exec(linkText);
    if (p) loc.page = Number(p[1]);
  }

  // Only the leading steps up may leave the agents' directory, and `RELATIVE`
  // lands them on a root. Check after decoding so a markdown-encoded parent
  // or Windows separator cannot bypass it.
  if (/[\\\x00-\x1f]/.test(s) || s.replace(UP, "").split("/").includes("..")) return null;
  if (s.startsWith("/")) {
    if (COMMAND.test(s)) return null;
    const m = ABSOLUTE.exec(s) ?? ABSOLUTE_COURSES.exec(s);
    if (m) return { kind: "path", path: stateRel(m[1]), ...loc };
    const top = ABSOLUTE_TOP.exec(s);
    return top && !namesOldStateFolder(top[1]) ? { kind: "path", path: top[1], ...loc } : null;
  }
  if (/\s/.test(path)) return null;
  const rel = RELATIVE.exec(s);
  if (rel) return { kind: "path", path: stateRel(rel[1]), ...loc };
  const up = UP_TOP.exec(s);
  if (up && !namesOldStateFolder(up[1])) return { kind: "path", path: up[1], ...loc };
  const cwd = AGENT_CWD.exec(s);
  if (cwd) return { kind: "path", path: `${AGENTS_DIR}/${cwd[1] ?? cwd[2]}`, ...loc };
  if (topLevel && TOP_LEVEL.test(s) && (s.includes("/") || bareName(s)) && !namesOldStateFolder(s))
    return { kind: "path", path: s, ...loc };
  if (tails && (COURSE_RELATIVE.test(s) || bareName(s) || folderedName(s)))
    return { kind: "tail", tail: s, ...loc };
  return null;
}

/** A citation with its file known from the shape alone, or null. `topLevel`
 *  as for `parseCitation`. */
export function fullCitation(raw: string | null | undefined, { topLevel = false } = {}): Citation | null {
  const c = parseCitation(raw, { tails: false, topLevel });
  return c?.kind === "path"
    ? {
        path: c.path,
        line: c.line,
        page: c.page,
        ...(c.at != null ? { at: c.at } : {}),
        ...(c.until != null ? { until: c.until } : {}),
      }
    : null;
}

/** The citation as one string, `path` plus `:97-120`, `#page=12`, `#t=723` or
 *  `#t=723-810` — what a chip copies as. */
export function citationText(c: Citation): string {
  if (c.line) {
    const { from, to } = c.line;
    return `${c.path}:${from}${to !== from ? `-${to}` : ""}`;
  }
  if (c.at != null) {
    return `${c.path}#t=${c.at}${c.until != null && c.until > c.at ? `-${c.until}` : ""}`;
  }
  return c.page ? `${c.path}#page=${c.page}` : c.path;
}

/** A parse artifact the student knows by its source: a `.md` in a course's
 *  synced `Files/` → the PDF or Office file it came from. Among the
 *  student's own files a `.md` is as likely a note, so it is taken as itself. */
export function parsedSourceOf(path: string): string | null {
  if (!isCoursePath(path) || !inFolder(path, FILES_DIR)) return null;
  return parsedMdSource(path);
}
