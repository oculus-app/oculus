/**
 * The page sizes of the PDFs a reply's slides name, read once per path for
 * the session (`pdf_open`, which takes none of `pdf_render`'s slots) and
 * shared by every figure naming the file, so a figure drawn again (a row
 * scrolled back, a reply committed) has its page's shape on its first paint.
 * A path the library move changed is followed through `path_moves`. A file
 * that can't be opened is remembered as missing until Drive changes.
 */
import { useEffect, useSyncExternalStore } from "react";
import { DRIVE_CHANGED_EVENT } from "@/lib/drive/listing";
import { resolveMoved } from "@/lib/files/pathMoves";
import { openPdf, type PdfPageSize } from "@/lib/pdf/pdfView";

/** The PDF as opened: the path it opened at (the move's, for an old path)
 *  and its pages; or "missing" for one that can't be found or opened. */
export type SlidePdf = { path: string; pages: PdfPageSize[] } | "missing";

/** Paths kept, least recently read dropped first; a size list is small. */
const MAX = 200;
const known = new Map<string, SlidePdf>();
const reading = new Set<string>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function keep(path: string, value: SlidePdf) {
  known.delete(path);
  known.set(path, value);
  while (known.size > MAX) known.delete(known.keys().next().value!);
}

async function pagesAt(path: string): Promise<PdfPageSize[]> {
  const doc = openPdf(path);
  try {
    return await doc.pages;
  } finally {
    doc.release();
  }
}

async function open(path: string): Promise<SlidePdf> {
  try {
    return { path, pages: await pagesAt(path) };
  } catch (error) {
    if (error !== "not-found") throw error;
    const moved = await resolveMoved(path).catch(() => null);
    if (!moved || moved === path) throw error;
    return { path: moved, pages: await pagesAt(moved) };
  }
}

function read(path: string) {
  if (reading.has(path) || known.has(path)) return;
  reading.add(path);
  open(path)
    .catch((error) => {
      console.warn("slide PDF unavailable", path, error);
      return "missing" as const;
    })
    .then((value) => {
      reading.delete(path);
      keep(path, value);
      notify();
    });
}

/** A file that was missing may have arrived: ask again next time. */
function forgetMissing() {
  let changed = false;
  for (const [path, value] of known)
    if (value === "missing") {
      known.delete(path);
      changed = true;
    }
  if (changed) notify();
}

function subscribe(fn: () => void): () => void {
  if (!listeners.size) window.addEventListener(DRIVE_CHANGED_EVENT, forgetMissing);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size) window.removeEventListener(DRIVE_CHANGED_EVENT, forgetMissing);
  };
}

/** The PDF at `path`, or undefined while it is read. */
export function useSlidePdf(path: string): SlidePdf | undefined {
  const value = useSyncExternalStore(
    subscribe,
    () => known.get(path),
    () => known.get(path),
  );
  useEffect(() => {
    if (value === undefined) read(path);
  }, [path, value]);
  return value;
}

/** Tests: forget every PDF read. */
export function resetSlidePdfs() {
  known.clear();
  reading.clear();
}
