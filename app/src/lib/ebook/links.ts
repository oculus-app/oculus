import type { ChapterEntry } from "./commands";

/**
 * Where a link in a chapter leads. The frame runs no script, and WebKit
 * calls no listener the app adds to a document whose frame forbids scripts,
 * so a click can't be caught inside it. Every link is rewritten instead
 * (`chapterDocument`) to `LINK_URL` plus its index: a click navigates the
 * frame to that address, the frame's `load` (an event on the app's own
 * `<iframe>`) reads the index back, and `linkTarget` says what the
 * original `href` meant. Nothing else in a book navigates anywhere.
 */

/** The address a rewritten link navigates the frame to, before its index. */
export const LINK_URL = "about:blank#oculus-link-";

export type LinkTarget =
  /** Another chapter of the book, and the place in it. */
  | { kind: "chapter"; id: string; fragment: string | null }
  /** A place in the chapter shown. */
  | { kind: "here"; fragment: string }
  /** A web page, opened as links in the app open. */
  | { kind: "web"; url: string };

/** The index a frame address carries, or null for any other address. */
export function linkIndex(href: string): number | null {
  if (!href.startsWith(LINK_URL)) return null;
  const n = Number(href.slice(LINK_URL.length));
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * What `href` from a chapter leads to, or null for nothing (a `mailto:`, a
 * file the book doesn't list as a chapter). A relative link names a file
 * in the book; it is matched to a chapter by its id, which EPUB tools write
 * as the file's name, with or without its extension, since `epub_open`
 * names chapters by id only.
 */
export function linkTarget(href: string, chapters: readonly ChapterEntry[]): LinkTarget | null {
  const raw = href.trim();
  if (!raw) return null;
  if (raw.startsWith("#")) return raw.length > 1 ? { kind: "here", fragment: decode(raw.slice(1)) } : null;
  if (/^https?:\/\//i.test(raw)) return { kind: "web", url: raw };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) return null;
  const hash = raw.indexOf("#");
  const fragment = hash >= 0 && hash < raw.length - 1 ? decode(raw.slice(hash + 1)) : null;
  const file = decode(raw.slice(0, hash >= 0 ? hash : undefined).split("?")[0].split("/").pop() ?? "");
  if (!file) return fragment ? { kind: "here", fragment } : null;
  const stem = file.replace(/\.[^.]+$/, "");
  const want = (id: string) => id === file || id === stem || id.toLowerCase() === file.toLowerCase() || id.toLowerCase() === stem.toLowerCase();
  const hit = chapters.find((c) => want(c.id));
  return hit ? { kind: "chapter", id: hit.id, fragment } : null;
}
