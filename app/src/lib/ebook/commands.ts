import { invoke } from "@tauri-apps/api/core";

/**
 * Rust's e-book commands (`app/src-tauri/src/library/files/ebook/`; see
 * docs/viewers.md, "Archives and e-books are read in Rust"). A refusal is
 * `outside-library`, `not-found` or a sentence to show as it is.
 */

export interface ChapterEntry {
  /** The manifest id `epub_chapter` takes. */
  id: string;
  title: string;
  /** Its file in the archive (`OEBPS/text/c1.xhtml`): a link in a chapter,
   *  resolved against that chapter's path, names this exactly. */
  path: string;
}

export interface Book {
  /** The package's title, else the file's name. */
  title: string;
  author: string | null;
  /** In reading order; empty when `drm`. */
  chapters: ChapterEntry[];
  drm: boolean;
  /** What was skipped and why, one sentence each. */
  notes: string[];
}

export interface Chapter {
  /** A whole HTML document: pictures and styles inlined, scripts and
   *  handlers removed. */
  html: string;
  title: string;
  /** Said when pictures or styles were left out for the size cap. */
  notice: string | null;
}

export const epubOpen = (relativePath: string) => invoke<Book>("epub_open", { relativePath });

export const epubChapter = (relativePath: string, id: string) => invoke<Chapter>("epub_chapter", { relativePath, id });

/** The no-viewer page's line for a book with DRM: Rust's own words. */
export const DRM_REASON = "This book is protected by DRM, so Oculus can't read it.";
