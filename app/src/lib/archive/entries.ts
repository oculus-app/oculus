import { ARCHIVE_CACHE_DIR } from "@/lib/files/statePaths";

/**
 * Which archive an opened entry came from. `archive_extract` writes an
 * entry to `<ARCHIVE_CACHE_DIR>/<key>/<entry path>`, where the key is a
 * hash, so the page showing the entry asks here to title it "dfa.py in
 * lab2-starter.zip". Kept for this run only: an entry restored after a
 * relaunch is titled by its own name.
 */

const sources = new Map<string, string>();

/** The `<ARCHIVE_CACHE_DIR>/<key>` folder a cached entry is under, and the
 *  entry's path inside the archive. */
function split(path: string): { folder: string; entry: string } | null {
  if (!path.startsWith(`${ARCHIVE_CACHE_DIR}/`)) return null;
  const rest = path.slice(ARCHIVE_CACHE_DIR.length + 1);
  const cut = rest.indexOf("/");
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { folder: path.slice(0, ARCHIVE_CACHE_DIR.length + 1 + cut), entry: rest.slice(cut + 1) };
}

/** Remember that `cached` (what `archive_extract` answered) is an entry of
 *  the archive at `archive`. */
export function rememberEntry(cached: string, archive: string): void {
  const at = split(cached);
  if (at) sources.set(at.folder, archive);
}

/** For a path in the archive cache: the entry's path inside its archive,
 *  and the archive's own path when this run opened it. */
export function archiveEntryOf(path: string): { entry: string; archive: string | null } | null {
  const at = split(path);
  return at ? { entry: at.entry, archive: sources.get(at.folder) ?? null } : null;
}
