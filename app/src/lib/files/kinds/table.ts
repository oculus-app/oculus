import {
  BookOpenText,
  Disc,
  FileArchive,
  FileAudio,
  FileC,
  FileCode,
  FileCpp,
  FileCSharp,
  FileCss,
  FileCsv,
  FileDoc,
  FileHtml,
  FileImage,
  FileIni,
  FileJpg,
  FileJs,
  FileJsx,
  FileLock,
  FileMd,
  FilePdf,
  FilePng,
  FilePpt,
  FilePy,
  FileRs,
  FileSql,
  FileSvg,
  FileText,
  FileTs,
  FileTsx,
  FileTxt,
  FileVideo,
  FileXls,
  FileZip,
  Notebook,
  Scribble,
  type Icon,
} from "@phosphor-icons/react";
import { isMac } from "@/lib/platform";
import type { KindSpec } from "./types";

type Spec = Pick<KindSpec, "label" | "extensions" | "viewer" | "icon" | "tone" | "drive"> & Partial<KindSpec>;

/** Each kind's glyph colour, written out whole so Tailwind finds the classes. */
const hue = {
  red: "text-filetype-red", orange: "text-filetype-orange", amber: "text-filetype-amber",
  yellow: "text-filetype-yellow", green: "text-filetype-green", teal: "text-filetype-teal",
  blue: "text-filetype-blue", slate: "text-filetype-slate", violet: "text-filetype-violet",
  purple: "text-filetype-purple", pink: "text-filetype-pink", rust: "text-filetype-rust",
  none: "text-muted-foreground",
} as const;

/** The same glyph and colour for each of `exts`. */
const glyph = (icon: Icon, tone: string, ...exts: string[]) =>
  Object.fromEntries(exts.map((ext) => [ext, { icon, tone }]));

const kind = (spec: Spec): KindSpec => ({
  source: false,
  parse: null,
  edit: false,
  make: false,
  card: null,
  importable: false,
  ...spec,
});

/**
 * Every file kind Oculus knows, the one place an extension is named
 * (`app/tests/repo/extensionLists.test.ts` holds the rest of `app/src` to
 * that). `app/tests/fixtures/files/kinds.json` mirrors the ids and their
 * extensions for Rust, which keeps its own `office`, `sheet` and `video`
 * lists. A kind with `viewer: null` opens on the no-viewer page until a
 * stage gives it a viewer, which is a change to its entry alone.
 */
export const KIND_TABLE = {
  pdf: kind({
    label: "PDF", extensions: ["pdf"], viewer: "pdf", icon: FilePdf, tone: hue.red, drive: "pdf",
    parse: "pdf", card: "pdf",
  }),
  /** Shown as the PDF LibreOffice makes of it (`file_view`). */
  office: kind({
    label: "Office document", extensions: ["pptx", "docx", "ppt", "doc", "ppsx", "pps", "odt", "odp", "rtf"],
    viewer: "office", icon: FileDoc, tone: hue.blue, drive: "document", parse: "pdf", card: "pdf",
    each: {
      docx: { label: "Word document" },
      doc: { label: "Word document" },
      pptx: { label: "PowerPoint presentation", icon: FilePpt, tone: hue.orange, drive: "slides" },
      ppt: { label: "PowerPoint presentation", icon: FilePpt, tone: hue.orange, drive: "slides" },
      ppsx: { label: "PowerPoint slide show", icon: FilePpt, tone: hue.orange, drive: "slides" },
      pps: { label: "PowerPoint slide show", icon: FilePpt, tone: hue.orange, drive: "slides" },
      odt: { label: "OpenDocument text" },
      odp: { label: "OpenDocument presentation", icon: FilePpt, tone: hue.orange, drive: "slides" },
      rtf: { label: "Rich text document" },
    },
  }),
  /** Shown as text tables, one per sheet. */
  sheet: kind({
    label: "Spreadsheet", extensions: ["xlsx", "xlsm", "xls", "ods", "csv"], viewer: "sheet", icon: FileXls, tone: hue.green, drive: "sheet",
    parse: "text",
    each: { csv: { icon: FileCsv, source: true } },
  }),
  video: kind({ label: "Video", extensions: ["mp4", "mov", "m4v", "webm"], viewer: "video", icon: FileVideo, tone: hue.pink, drive: "video" }),
  markdown: kind({
    label: "Markdown", extensions: ["md", "markdown", "mdx"], viewer: "markdown", icon: FileMd, tone: hue.purple, drive: "note",
    source: true, edit: true, make: true, card: "markdown",
  }),
  /** Prose with no markup, read in the code viewer with no grammar. */
  text: kind({
    label: "Text", extensions: ["txt", "text", "log", "vtt", "srt"], viewer: "text", icon: FileText, tone: hue.none,
    drive: "document", source: true, card: "plain",
    each: glyph(FileTxt, hue.none, "txt"),
  }),
  /** Data and settings files with no grammar of their own. */
  config: kind({
    label: "Plain text",
    extensions: ["tsv", "ndjson", "jsonl", "ini", "cfg", "conf", "env", "gitignore", "lock", "diff", "patch"],
    viewer: "text", icon: FileText, tone: hue.none, drive: "code", source: true, card: "code",
    each: { ...glyph(FileIni, hue.none, "ini", "cfg", "conf", "env"), ...glyph(FileLock, hue.none, "lock") },
  }),
  /** Each extension names a grammar `fileLanguage` knows (held to it by a test). */
  code: kind({
    label: "Code",
    extensions: [
      "c", "h", "cpp", "cc", "cxx", "hpp", "hh", "cs", "java", "kt", "kts", "scala", "swift", "go", "rs",
      "py", "pyw", "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "php", "rb", "pl", "pm",
      "lua", "r", "jl", "dart", "hs", "ml", "mli", "erl", "clj", "lisp", "scm", "m",
      "sh", "bash", "sql", "css", "scss", "json", "yaml", "yml", "toml", "xml", "tex", "vhd", "vhdl", "sv",
    ],
    viewer: "code", icon: FileCode, tone: hue.slate, drive: "code", source: true, card: "code",
    each: {
      ...glyph(FileC, hue.slate, "c", "h"),
      ...glyph(FileCpp, hue.slate, "cpp", "cc", "cxx", "hpp", "hh"),
      ...glyph(FileCSharp, hue.violet, "cs"),
      ...glyph(FilePy, hue.blue, "py", "pyw"),
      ...glyph(FileJs, hue.yellow, "js", "mjs", "cjs"),
      ...glyph(FileJsx, hue.teal, "jsx"),
      ...glyph(FileTs, hue.blue, "ts", "mts", "cts"),
      ...glyph(FileTsx, hue.teal, "tsx"),
      ...glyph(FileRs, hue.rust, "rs"),
      ...glyph(FileSql, hue.amber, "sql"),
      ...glyph(FileCss, hue.violet, "css", "scss"),
      ...glyph(FileCode, hue.amber, "json"),
      ...glyph(FileCode, hue.rust, "java", "swift"),
      ...glyph(FileCode, hue.teal, "go", "tex"),
      ...glyph(FileCode, hue.none, "sh", "bash"),
    },
  }),
  /** Always an `<img>`: an SVG is active content and is never inlined. */
  picture: kind({
    label: "Picture", extensions: ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"], viewer: "picture",
    icon: FileImage, tone: hue.teal, drive: "image", card: "picture", importable: true,
    each: {
      png: { icon: FilePng },
      jpg: { icon: FileJpg },
      jpeg: { icon: FileJpg },
      bmp: { importable: false },
      svg: { icon: FileSvg, tone: hue.amber, source: true, importable: false },
    },
  }),
  /** WebKit on macOS draws HEIC and TIFF; WebView2 draws neither (docs/viewers.md). */
  heic: kind({
    label: "HEIC picture", extensions: ["heic", "heif"], viewer: isMac ? "picture" : null, icon: FileImage, tone: hue.teal,
    drive: "image", card: "picture", importable: true,
  }),
  tiff: kind({
    label: "TIFF picture", extensions: ["tif", "tiff"], viewer: isMac ? "picture" : null, icon: FileImage, tone: hue.teal,
    drive: "image", card: "picture",
  }),
  /** Runs live in a sandboxed frame, with its source a click away. */
  page: kind({
    label: "Web page", extensions: ["html", "htm"], viewer: "page", icon: FileHtml, tone: hue.orange, drive: "code",
    source: true, card: "code",
  }),
  /** Played over the media server, as a video is; every one decodes in WebKit (docs/viewers.md). */
  audio: kind({
    label: "Audio", extensions: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"], viewer: "audio", icon: FileAudio, tone: hue.violet, drive: "audio",
    card: "audio",
  }),
  /** Listed by Rust (`archive_list`), each entry opening in its own viewer. */
  archive: kind({
    label: "Archive", extensions: ["zip", "tar", "gz", "tgz"], viewer: "archive", icon: FileArchive, tone: hue.amber, drive: "archive",
    each: { zip: { icon: FileZip } },
  }),
  /** Archives Rust doesn't read: 7z and rar, and a Java archive, which is a
   *  program rather than files to open. */
  "archive-other": kind({ label: "Archive", extensions: ["7z", "rar", "jar"], viewer: null, icon: FileArchive, tone: hue.amber, drive: "archive" }),
  /** Cells and their saved outputs, read-only; nothing runs. */
  jupyter: kind({
    label: "Jupyter notebook", extensions: ["ipynb"], viewer: "jupyter", icon: FilePy, tone: hue.orange, drive: "code", source: true, card: "code",
  }),
  /** A chapter at a time from Rust (`epub_open`, `epub_chapter`). */
  epub: kind({ label: "E-book", extensions: ["epub"], viewer: "ebook", icon: BookOpenText, tone: hue.rust, drive: "other" }),
  /** Apple's formats, which LibreOffice converts badly (docs/parsing.md). */
  "office-other": kind({
    label: "Document", extensions: ["key", "pages", "numbers"], viewer: null,
    icon: FileDoc, tone: hue.blue, drive: "document",
    each: {
      key: { label: "Keynote presentation", icon: FilePpt, tone: hue.orange, drive: "slides" },
      pages: { label: "Pages document" },
      numbers: { label: "Numbers spreadsheet", icon: FileXls, tone: hue.green, drive: "sheet" },
    },
  }),
  /** Video the WebView can't play. */
  "video-other": kind({ label: "Video", extensions: ["mkv", "avi"], viewer: null, icon: FileVideo, tone: hue.pink, drive: "video" }),
  psd: kind({ label: "Photoshop file", extensions: ["psd"], viewer: null, icon: FileImage, tone: hue.teal, drive: "image" }),
  dmg: kind({ label: "Disk image", extensions: ["dmg"], viewer: null, icon: Disc, tone: hue.none, drive: "other" }),
  /** The student's drawings, opened by the whiteboard editor on their page. */
  whiteboard: kind({
    label: "Whiteboard", extensions: ["whiteboard"], viewer: "drawing", icon: Scribble, tone: hue.purple, drive: "whiteboard",
    edit: true, make: true, card: "drawing",
  }),
  notebook: kind({
    label: "Notebook", extensions: ["notebook"], viewer: "drawing", icon: Notebook, tone: hue.purple, drive: "notebook",
    edit: true, make: true, card: "drawing",
  }),
} satisfies Record<string, KindSpec>;

export type KindId = keyof typeof KIND_TABLE;
