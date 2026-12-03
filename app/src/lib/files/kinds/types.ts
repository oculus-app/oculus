import type { Icon } from "@phosphor-icons/react";
import type { DriveKind } from "@/lib/drive/filters";

/** Which viewer draws a kind (`FilePreview`, `FileViewer`). `drawing` is the
 *  whiteboard editor, which only a file's row can open; `jupyter` is a
 *  Jupyter notebook (the drawing kind owns the word "notebook"). */
export type ViewerId =
  | "pdf" | "office" | "sheet" | "video" | "audio" | "markdown" | "picture" | "page" | "code" | "text" | "drawing"
  | "archive" | "jupyter" | "ebook";

/** What a Drive card draws for a kind (`Thumbnail`): a PDF's first page (an
 *  Office file's converted PDF), the picture, a drawing, the start of the
 *  text as markdown, plain text or code, or a sound's length on its glyph. */
export type CardFace = "pdf" | "picture" | "drawing" | "markdown" | "plain" | "code" | "audio";

/** What the pipeline makes of a kind: `pdf` parses its PDF and embeds the
 *  pages (the Search face), `text` converts it to text and stops there. */
export type ParseFace = "pdf" | "text";

/** The fields an extension may set for itself, over its kind's. */
export interface PerExtension {
  /** What the file is called in words (the no-viewer page's kind line). */
  label: string;
  icon: Icon;
  /** The glyph's colour class: a `text-filetype-*` hue, or
   *  `text-muted-foreground` for plain text and files with no colour. */
  tone: string;
  /** Where Drive's Type filter files it. */
  drive: DriveKind;
  /** The file's bytes are text: it has a Source face, and `oculus read`
   *  prints it as it is on disk. */
  source: boolean;
  card: CardFace | null;
  /** A bitmap other surfaces take in as a picture: the chat composer's
   *  attachments (Rust still sniffs the bytes) and a drawing's drop. */
  importable: boolean;
}

/** One kind as the table declares it. The plan's faces: View is `viewer`,
 *  Edit `edit`, New `make`, Text `parse` or `source`, Search `parse: "pdf"`,
 *  Card `card`. */
export interface KindSpec extends PerExtension {
  /** Lower-case, without the dot. No extension belongs to two kinds. */
  extensions: readonly string[];
  viewer: ViewerId | null;
  parse: ParseFace | null;
  /** The student's own file of this kind opens in an editor. */
  edit: boolean;
  /** Drive's New menu makes one. */
  make: boolean;
  /** Per-extension overrides of the shared fields. */
  each?: Readonly<Record<string, Partial<PerExtension>>>;
}

/** One file's kind: its kind's entry with its extension's overrides applied. */
export interface FileKind extends Omit<KindSpec, "each"> {
  /** The kind's id in the table, or `unknown` for an extension it lacks. */
  id: string;
  /** The extension it was read from, lower-case; empty for none. */
  ext: string;
}
