/**
 * A Jupyter notebook's JSON (nbformat 4) read into what the viewer draws:
 * cells in order, each code cell with its `In [n]` and its saved outputs by
 * type. Nothing runs. Pictures stay base64 until a cell mounts them as blob
 * URLs (`pictureBlob`). `notebookOf` parses a file's text once per text, so
 * a remount or a second pane never parses a 40 MB notebook again. The CLI's
 * markdown copy for agents is Rust's (`app/src-tauri/src/pages/jupyter/`),
 * whose sentences these match. See docs/viewers.md.
 */

export type PictureMime = "image/png" | "image/jpeg" | "image/gif" | "image/svg+xml";

export type Output =
  /** A stream (stdout, stderr) or a result's `text/plain`; may hold ANSI escapes. */
  | { type: "text"; text: string; stderr: boolean }
  | { type: "error"; ename: string; evalue: string; traceback: string[] }
  /** `data` is base64, or an SVG's own text; `width` the CSS width the
   *  output asks for (a retina plot is drawn at half its pixels). */
  | { type: "picture"; mime: PictureMime; data: string; width?: number }
  /** Untrusted markup, sanitised where it is drawn; `plain` is the result's
   *  `text/plain`, for an HTML output that sanitises to nothing. */
  | { type: "html"; html: string; plain: string | null }
  /** `text/markdown`, or `text/latex` as display maths. */
  | { type: "markdown"; text: string };

export interface Attachment {
  mime: PictureMime;
  data: string;
}

export interface Cell {
  kind: "markdown" | "code" | "raw";
  source: string;
  /** The code cell's execution count: `In [n]`; null when it never ran. */
  count: number | null;
  outputs: Output[];
  /** A markdown cell's pasted pictures, by the name `attachment:` links use. */
  attachments: Record<string, Attachment>;
}

export interface Notebook {
  /** The kernel's language, for highlighting; empty when it says none. */
  language: string;
  cells: Cell[];
}

/** Picked in this order from a result's bundle, as Jupyter's own display
 *  order has it (scripts and widgets have no place here). */
const PICTURES: readonly PictureMime[] = ["image/svg+xml", "image/png", "image/jpeg", "image/gif"];

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/** A multiline field: one string, or the list of lines nbformat writes. */
function multiline(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && v.every((line) => typeof line === "string")) return v.join("");
  return null;
}

/** `text` with one trailing newline dropped, as Jupyter draws an output. */
const trimEnd = (text: string) => text.replace(/\n$/, "");

/** The width an output's metadata gives a picture, as Jupyter reads it. */
function widthOf(metadata: unknown, mime: string): number | undefined {
  const m = isRecord(metadata) && isRecord(metadata[mime]) ? (metadata[mime] as Json) : null;
  return m && typeof m.width === "number" && m.width > 0 ? m.width : undefined;
}

/** A bundle's richest form this viewer draws, else its `text/plain`. */
function fromBundle(data: Json, metadata: unknown): Output | null {
  const plain = multiline(data["text/plain"]);
  const html = multiline(data["text/html"]);
  if (html != null) return { type: "html", html, plain: plain == null ? null : trimEnd(plain) };
  for (const mime of PICTURES) {
    const raw = multiline(data[mime]);
    if (raw == null) continue;
    const width = widthOf(metadata, mime);
    return { type: "picture", mime, data: mime === "image/svg+xml" ? raw : raw.replace(/\s+/g, ""), ...(width ? { width } : {}) };
  }
  const md = multiline(data["text/markdown"]);
  if (md != null) return { type: "markdown", text: md };
  const latex = multiline(data["text/latex"]);
  if (latex != null) return { type: "markdown", text: latex.includes("$") ? latex : `$$\n${latex.trim()}\n$$` };
  if (plain != null) return { type: "text", text: trimEnd(plain), stderr: false };
  return null;
}

function output(raw: unknown): Output | null {
  if (!isRecord(raw)) return null;
  switch (raw.output_type) {
    case "stream": {
      const text = multiline(raw.text);
      return text == null ? null : { type: "text", text, stderr: raw.name === "stderr" };
    }
    case "execute_result":
    case "display_data":
      return isRecord(raw.data) ? fromBundle(raw.data, raw.metadata) : null;
    case "error":
      return {
        type: "error",
        ename: typeof raw.ename === "string" ? raw.ename : "",
        evalue: typeof raw.evalue === "string" ? raw.evalue : "",
        traceback: Array.isArray(raw.traceback) ? raw.traceback.filter((l): l is string => typeof l === "string") : [],
      };
    default:
      return null;
  }
}

/** A cell's outputs, consecutive writes to one stream joined as Jupyter
 *  shows them, each with its trailing newline dropped. */
function outputs(raw: unknown): Output[] {
  if (!Array.isArray(raw)) return [];
  const out: Output[] = [];
  let lastStream = false;
  for (const item of raw) {
    const next = output(item);
    if (!next) continue;
    const stream = isRecord(item) && item.output_type === "stream";
    const last = out[out.length - 1];
    if (stream && lastStream && next.type === "text" && last?.type === "text" && last.stderr === next.stderr) {
      last.text += next.text;
      continue;
    }
    out.push(next);
    lastStream = stream;
  }
  for (const o of out) if (o.type === "text") o.text = trimEnd(o.text);
  return out;
}

function attachments(raw: unknown): Record<string, Attachment> {
  const out: Record<string, Attachment> = {};
  if (!isRecord(raw)) return out;
  for (const [name, bundle] of Object.entries(raw)) {
    if (!isRecord(bundle)) continue;
    const mime = PICTURES.find((m) => multiline(bundle[m]) != null);
    if (mime) out[name] = { mime, data: multiline(bundle[mime])!.replace(/\s+/g, "") };
  }
  return out;
}

function cell(raw: unknown): Cell | null {
  if (!isRecord(raw)) return null;
  const kind = raw.cell_type;
  if (kind !== "markdown" && kind !== "code" && kind !== "raw") return null;
  return {
    kind,
    source: multiline(raw.source) ?? "",
    count: kind === "code" && typeof raw.execution_count === "number" ? raw.execution_count : null,
    outputs: kind === "code" ? outputs(raw.outputs) : [],
    attachments: kind === "markdown" ? attachments(raw.attachments) : {},
  };
}

function language(metadata: unknown): string {
  if (!isRecord(metadata)) return "";
  const pick = (outer: string, inner: string) => {
    const v = isRecord(metadata[outer]) ? (metadata[outer] as Json)[inner] : null;
    return typeof v === "string" && v ? v : null;
  };
  return pick("kernelspec", "language") ?? pick("language_info", "name") ?? "";
}

/** The notebook in `text` (named `name`), or an Error whose message says why
 *  not, in the words `oculus read` uses. */
export function parseNotebook(name: string, text: string): Notebook {
  const unreadable = () => new Error(`${name} isn't a Jupyter notebook Oculus can read.`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw unreadable();
  }
  if (!isRecord(json) || typeof json.nbformat !== "number") throw unreadable();
  if (json.nbformat < 4) throw new Error(`This is a version ${json.nbformat} notebook; open it in Jupyter to upgrade it.`);
  if (!Array.isArray(json.cells)) throw unreadable();
  return {
    language: language(json.metadata),
    cells: json.cells.map(cell).filter((c): c is Cell => c != null),
  };
}

/** Notebooks kept parsed; one per path, the most recent few. */
const KEPT = 4;
const parsed = new Map<string, { text: string; notebook: Notebook }>();

/** `parseNotebook`, once per path and text: the same text read again (a
 *  remount, the file in two panes) is not parsed again. */
export function notebookOf(path: string, text: string): Notebook {
  const hit = parsed.get(path);
  if (hit && hit.text === text) {
    parsed.delete(path);
    parsed.set(path, hit);
    return hit.notebook;
  }
  const notebook = parseNotebook(path.slice(path.lastIndexOf("/") + 1), text);
  parsed.delete(path);
  parsed.set(path, { text, notebook });
  while (parsed.size > KEPT) parsed.delete(parsed.keys().next().value!);
  return notebook;
}

/** A picture output's bytes, for a blob URL. */
export function pictureBlob(mime: PictureMime, data: string): Blob {
  if (mime === "image/svg+xml") return new Blob([data], { type: mime });
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** A text output's lines and how many to show before Show more: all of a
 *  short one, `CLIP_LINES` of one at least `CLIP_AT` long. */
export const CLIP_LINES = 8;
export const CLIP_AT = 12;

export function clipLines(text: string): { lines: string[]; shown: number } {
  const lines = text.split("\n");
  return { lines, shown: lines.length >= CLIP_AT ? CLIP_LINES : lines.length };
}

/** A markdown cell's source with `attachment:name` links made fragment
 *  links (`#attachment=name`), which the renderer keeps and the cell's
 *  picture component maps to the attachment's blob URL. */
export function attachmentLinks(source: string): string {
  return source.replace(/\]\(\s*<?attachment:([^)\s>]+)>?/g, (_, name: string) => `](#attachment=${name}`);
}
