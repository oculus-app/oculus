import type { LibraryFileHit } from "@/lib/db";
import { readCourseFile } from "@/lib/files/courseFiles";

interface Entry {
  stamp: string;
  text: Promise<string>;
}

/** Text by library path. A row's scrape and change stamps say when the file
 *  was rewritten, so an unchanged file is read from disk once per session. */
const cache = new Map<string, Entry>();
const stampOf = (f: LibraryFileHit) => [f.scraped_at, f.content_changed_at, f.modified_at, f.size_bytes].join("|");

/** Reads at once; each is one command round trip. */
const PARALLEL_READS = 24;

export interface SyncedText {
  file: LibraryFileHit;
  markdown: string;
}

/**
 * `files`' markdown, in order. A file that cannot be read is left out and
 * counted, never cached, so the next search tries it again and the caller can
 * say how many were not searched.
 */
export async function readSyncedText(
  files: readonly LibraryFileHit[],
  read: (relativePath: string) => Promise<string> = readCourseFile,
): Promise<{ read: SyncedText[]; unreadable: number }> {
  const results: (SyncedText | null)[] = new Array(files.length).fill(null);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < files.length; i = next++) {
      const file = files[i];
      const stamp = stampOf(file);
      let entry = cache.get(file.relative_path);
      if (!entry || entry.stamp !== stamp) {
        entry = { stamp, text: read(file.relative_path) };
        cache.set(file.relative_path, entry);
      }
      try {
        results[i] = { file, markdown: await entry.text };
      } catch {
        if (cache.get(file.relative_path) === entry) cache.delete(file.relative_path);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_READS, files.length) }, worker));
  const found = results.filter((r): r is SyncedText => r !== null);
  return { read: found, unreadable: files.length - found.length };
}

/** Forgets every cached file (tests). */
export function clearSyncedText(): void {
  cache.clear();
}
