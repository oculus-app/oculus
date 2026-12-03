import { invoke } from "@tauri-apps/api/core";
import type { ImportedFile } from "@/lib/files/uploads";

/**
 * Rust's archive commands (`app/src-tauri/src/library/files/archive/`; see
 * docs/viewers.md, "Archives and e-books are read in Rust"). Paths are
 * data-dir-relative. A refusal is `outside-library`, `not-found` or a
 * sentence to show as it is (`fileViewProblem`); Extract here's is Drive's
 * JSON `DriveError` (`parseDriveError`).
 */

export interface ArchiveEntry {
  /** Normalised, `/`-separated: what `archive_extract` takes. */
  path: string;
  size: number;
  /** Unix milliseconds. */
  modified: number | null;
  dir: boolean;
}

export interface ArchiveListing {
  /** Sorted by path, with the folders an entry only implies. */
  entries: ArchiveEntry[];
  /** More entries than Rust lists; the rest are left out. */
  truncated: boolean;
  /** Entries whose names could leave their folder: never listed. */
  refused: number;
  /** Why the entries can't be opened (a password, a compression Oculus
   *  can't read), though their names are listed. */
  unsupported: string | null;
}

export interface Unpacked {
  /** The new folder (or a lone gzip's file), data-dir-relative. */
  path: string;
  files: number;
  skipped: { entry: string; why: string }[];
  /** Why it stopped part-way; what was written stays. */
  stopped: string | null;
  /** The rows Drive made, whose parses the caller starts. */
  added: ImportedFile[];
}

export const archiveList = (relativePath: string) => invoke<ArchiveListing>("archive_list", { relativePath });

/** One entry written to the view cache; its data-dir-relative path, to open
 *  through `openPath` like any file. */
export const archiveExtract = (relativePath: string, entry: string) =>
  invoke<{ path: string }>("archive_extract", { relativePath, entry }).then((r) => r.path);

/** Extract here: the whole archive into a new folder beside it, in the
 *  student's own files only. */
export const archiveExtractAll = (relativePath: string) => invoke<Unpacked>("archive_extract_all", { relativePath });
