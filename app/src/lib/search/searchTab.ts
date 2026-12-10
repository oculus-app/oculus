/**
 * The Search tab's route table and keyboard rules as plain data, so the page,
 * the rail's glass icon and the tests share one reading of them
 * (`app/src/pages/search/SearchPage.tsx`).
 */

import { FILE_PREVIEW_ROUTE, TOP_LEVEL_FILE_ROUTE } from "@/lib/files/labels";

export const SEARCH_HREF = "/search";

export type SearchMode = "types" | "subjects" | "goto" | "content";

export const SEARCH_MODES: { id: SearchMode; label: string }[] = [
  { id: "types", label: "Types" },
  { id: "subjects", label: "Subjects" },
  { id: "goto", label: "Go to" },
  { id: "content", label: "Course content" },
];

export function searchModeHref(mode: SearchMode): string {
  return `${SEARCH_HREF}/${mode}`;
}

/** Whether `path` (with or without a query string) is a Search page. */
export function isSearchPath(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return pathname === SEARCH_HREF || pathname.startsWith(`${SEARCH_HREF}/`);
}

/** The mode a path names, or null for the start page; an unknown mode is the
 *  start page too, so a stale saved path still lands somewhere. */
export function searchModeOf(pathname: string): SearchMode | null {
  const name = pathname.split("/")[2];
  return SEARCH_MODES.find((m) => m.id === name)?.id ?? null;
}

/**
 * The tab the rail's glass icon brings forward: the most recently opened one
 * whose main pane is on a Search page. Tab ids only grow, so the highest id is
 * the latest opened.
 */
export function mostRecentSearchTab(tabs: readonly { id: number; path: string }[]): number | undefined {
  let found: number | undefined;
  for (const t of tabs) if (isSearchPath(t.path) && (found === undefined || t.id > found)) found = t.id;
  return found;
}

export type EscapeStep = "close-side" | "clear" | "up" | "none";

/** What Esc does, in order: close the side panel, clear the text, go up one
 *  level; at the start with nothing typed it does nothing. */
export function escapeStep(s: { sideOpen: boolean; query: string; mode: SearchMode | null }): EscapeStep {
  if (s.sideOpen) return "close-side";
  if (s.query !== "") return "clear";
  return s.mode ? "up" : "none";
}

/** The next row index for an arrow key in a list of `count` rows, where
 *  `from` is the focused row (-1 for the field). `field` is "up past the
 *  first row" and no move is `null`. Neither end wraps. */
export function moveFocus(from: number, key: "ArrowDown" | "ArrowUp", count: number): number | "field" | null {
  if (count === 0) return null;
  if (key === "ArrowDown") return from + 1 < count ? from + 1 : null;
  return from <= 0 ? "field" : from - 1;
}

/** Whether a row opens beside the results, with Search staying: a lecture, a
 *  file or slide, an Ed post (all pages of `/subjects/<id>/file|lecture`, a
 *  top-level file or a file preview). A subject, a Go to page or a type opens
 *  in the Search pane itself. ⌘↵ and ⌘-click open a tab for either. */
export function opensBeside(path: string): boolean {
  const pathname = path.split("?")[0];
  return (
    pathname === FILE_PREVIEW_ROUTE ||
    pathname === TOP_LEVEL_FILE_ROUTE ||
    /^\/subjects\/\d+\/(file|lecture)$/.test(pathname)
  );
}

/** The page one level above a Search path: a type goes to Types, a mode to the
 *  start. The Search start has none. */
export function searchUpHref(pathname: string): string | null {
  const parts = pathname.split("?")[0].split("/").filter(Boolean);
  if (parts[0] !== "search" || parts.length < 2) return null;
  return parts.length > 2 ? searchModeHref(searchModeOf(pathname) ?? "types") : SEARCH_HREF;
}
