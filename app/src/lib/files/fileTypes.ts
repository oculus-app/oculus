import {
  ChalkboardTeacher,
  Notebook,
  Scribble,
  ChatsCircle,
  FileText,
  Megaphone,
  NotePencil,
  PencilLine,
  Rocket,
  Stack,
  type Icon,
} from "@phosphor-icons/react";
import { parsedMdOf } from "@/lib/files/libraryLayout";
import { extensionsOf, extensionsWhere, fileKindOf } from "@/lib/files/kinds";

/**
 * The questions the pipeline, the file page and the lists ask of a file's
 * name, each answered by the table of kinds (`lib/files/kinds/`).
 */

/** Office formats stored with a derived sibling PDF ("deck.pptx" →
 *  "deck.pptx.pdf"). Mirrors OFFICE_EXTS in library/paths/file_types.rs. */
export const OFFICE_EXTS = extensionsOf("office");

/** Spreadsheets, converted in Rust to text beside them ("marks.xlsx" →
 *  "marks.xlsx.md", one page per sheet); never PDF-backed, never embedded.
 *  Mirrors SHEET_EXTS in library/paths/file_types.rs. */
export const SHEET_EXTS = extensionsOf("sheet");

/** Source files the code viewer shows with their grammar, each one
 *  `fileLanguage` knows (`codeLanguages.ts`, held to it by a test). */
export const CODE_EXTS = extensionsOf("code");

const sqlList = (exts: string[]) => `(${exts.map((e) => `'${e}'`).join(", ")})`;

/** The PDF-backed extensions as a SQL list, for `lower(file_type) IN …`. */
export const PDF_BACKED_SQL_LIST = sqlList(extensionsWhere((k) => k.parse === "pdf"));

/** Every file with a File Activity row: the PDF-backed ones and spreadsheets. */
export const PIPELINE_SQL_LIST = sqlList(extensionsWhere((k) => k.parse != null));

export function isOfficeFile(filename: string): boolean {
  return fileKindOf(filename).id === "office";
}

/** The PDF that viewing/parsing/embedding use: the file itself, the derived
 *  sibling for Office documents, else null. Mirrors `doc_pdf_rel` in library/paths/file_types.rs. */
export function docPdfRelPath(file: { filename: string; relative_path: string }): string | null {
  const { id } = fileKindOf(file.filename);
  if (id === "pdf") return file.relative_path;
  if (id === "office") return `${file.relative_path}.pdf`;
  return null;
}

/** True when the file goes through the PDF parse/embed pipeline. */
export function isPdfBacked(filename: string): boolean {
  return fileKindOf(filename).parse === "pdf";
}

export function isSheetFile(filename: string): boolean {
  return fileKindOf(filename).id === "sheet";
}

/** True when the file has a File Activity row: download → parse (for a
 *  spreadsheet, its conversion to text), and embed only if PDF-backed. */
export function isPipelineFile(filename: string): boolean {
  return fileKindOf(filename).parse != null;
}

/** A file in an Ed lesson's folder — a PDF slide or a challenge's
 *  workspace file under `lessons/<id>-<slug>/` — rather than a lesson. It is a
 *  download like `files/`, so it opens and titles like one. A workspace's own
 *  markdown counts as a page. */
export function isLessonAsset(file: { category: string | null; filename: string }): boolean {
  return file.category === "lessons" && fileKindOf(file.filename).id !== "markdown";
}

/** True for a video the media player plays. Videos never enter the
 *  parse/embed pipeline. Mirrors VIDEO_EXTS in sync/mod.rs. */
export function isVideoFile(filename: string): boolean {
  return fileKindOf(filename).id === "video";
}

/** True for a picture the file page draws, as an `<img>`. */
export function isPictureFile(filename: string): boolean {
  return fileKindOf(filename).viewer === "picture";
}

/** True for a source file the code viewer shows with its grammar. */
export function isCodeFile(filename: string): boolean {
  return fileKindOf(filename).viewer === "code";
}

/** The derived markdown of a PDF-backed file or spreadsheet: "a.pdf" →
 *  "a.md", "deck.pptx" → "deck.pptx.md", "marks.xlsx" → "marks.xlsx.md". */
export function parsedMdRelPath(file: { filename: string; relative_path: string }): string | null {
  const { id } = fileKindOf(file.filename);
  if (id === "pdf") return parsedMdOf(file.relative_path);
  if (id === "office" || id === "sheet") return `${file.relative_path}.md`;
  return null;
}

/** A file's icon in a mixed-category list, matching its subject tab's glyph;
 *  only downloads fall through to `fileIconFor`. */
export function categoryIconFor(file: {
  category: string | null;
  filename: string;
}): Icon {
  switch (file.category) {
    case "announcement": return Megaphone;
    case "assignment": return PencilLine;
    case "quiz": return Rocket;
    case "ed": return ChatsCircle;
    case "lessons": return isLessonAsset(file) ? fileIconFor(file.filename) : ChalkboardTeacher;
    case "module": return Stack;
    case "file":
    case "upload":
    case "image": return fileIconFor(file.filename);
    case "document": return NotePencil;
    case "whiteboard": return Scribble;
    case "notebook": return Notebook;
    default: return FileText;
  }
}

/** The file's icon by its kind, `File` when no kind claims its extension. */
export function fileIconFor(filename: string): Icon {
  return fileKindOf(filename).icon;
}

/**
 * The inverse of `parsedMdRelPath`, for an agent citing derived markdown that
 * has no row of its own: "a.md" → "a.pdf", "deck.pptx.md" → "deck.pptx",
 * "marks.xlsx.md" → "marks.xlsx". Only called after a direct lookup misses.
 */
export function parsedMdSource(path: string): string | null {
  if (!/\.md$/i.test(path)) return null;
  const stem = path.slice(0, -3);
  return isOfficeFile(stem) || isSheetFile(stem) ? stem : `${stem}.pdf`;
}
