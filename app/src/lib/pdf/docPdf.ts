import { create } from "zustand";

/** Rust's `sync::doc_pdf::READY_EVENT`: an Office file's PDF landed, where
 *  it was missing or (`replaced`) older than the original. */
export const DOC_PDF_READY_EVENT = "doc-pdf-ready";

interface DocPdfState {
  /** Per Office file, how many times its PDF has landed this session. */
  landed: Record<string, number>;
  land: (relativePath: string) => void;
}

/** Bumped by `doc-pdf-ready` (`useDriveEvents`), so a Drive card that drew
 *  its glyph for want of a PDF tries its picture again. */
export const useDocPdfStore = create<DocPdfState>((set) => ({
  landed: {},
  land: (relativePath) =>
    set((s) => ({ landed: { ...s.landed, [relativePath]: (s.landed[relativePath] ?? 0) + 1 } })),
}));
