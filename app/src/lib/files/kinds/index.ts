import { File } from "@phosphor-icons/react";
import { KIND_TABLE, type KindId } from "./table";
import type { FileKind, KindSpec } from "./types";

export type { CardFace, FileKind, KindSpec, ParseFace, PerExtension, ViewerId } from "./types";
export type { KindId };

/**
 * What a file is, by its name: the table of kinds (`table.ts`) read once per
 * extension. Everything in `app/src` that decides by extension asks here;
 * see docs/viewers.md, "Every file opens in the app".
 */

/** Every kind's id, in the table's order. */
export const KIND_IDS = Object.keys(KIND_TABLE) as KindId[];

/** A name whose extension no kind claims, or that has none. */
const UNKNOWN: Omit<FileKind, "ext"> = {
  id: "unknown",
  label: "File",
  extensions: [],
  viewer: null,
  icon: File,
  tone: "text-muted-foreground",
  drive: "other",
  source: false,
  parse: null,
  edit: false,
  make: false,
  card: null,
  importable: false,
};

const resolve = (id: string, spec: KindSpec, ext: string): FileKind => {
  const { each, ...shared } = spec;
  return { ...shared, ...each?.[ext], id, ext };
};

const BY_EXT = new Map<string, FileKind>();
for (const id of KIND_IDS) {
  const spec: KindSpec = KIND_TABLE[id];
  for (const ext of spec.extensions) BY_EXT.set(ext, resolve(id, spec, ext));
}

/** The extension after the last dot, lower-case; empty for none. */
export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i === -1 ? "" : name.slice(i + 1).toLowerCase();
}

/** The kind of the file `name` (a name or a path), `unknown` for an
 *  extension no kind claims. The one place in `app/src` an extension is read. */
export function fileKindOf(name: string): FileKind {
  const ext = extensionOf(name);
  return BY_EXT.get(ext) ?? { ...UNKNOWN, ext };
}

/** Whether `name` (a name or a path) opens on the no-viewer page, whose
 *  button is the way out to another app: a kind the table gives no viewer.
 *  An extension no kind claims may read as text, so it is not counted; a
 *  row asks this of the kind alone, never of Rust. */
export function leavesOculus(name: string): boolean {
  const kind = fileKindOf(name);
  return kind.viewer === null && kind.id !== UNKNOWN.id;
}

/** One kind's entry as the table declares it. */
export function kindById(id: KindId): KindSpec {
  return KIND_TABLE[id];
}

/** The extensions of `ids`, in the table's order. */
export function extensionsOf(...ids: KindId[]): string[] {
  return ids.flatMap((id) => [...KIND_TABLE[id].extensions]);
}

/** Every extension whose kind answers `test`, in the table's order. */
export function extensionsWhere(test: (kind: FileKind) => boolean): string[] {
  return [...BY_EXT.values()].filter(test).map((k) => k.ext);
}

/** Names an agent may cite bare in a reply (`notes.pdf`, `Receipts/march.png`):
 *  the documents, text and pictures it reads. Code names stay code. */
const CITED: ReadonlySet<string> = new Set(["pdf", "office", "sheet", "markdown", "text", "picture"]);

export function isCitedName(name: string): boolean {
  return CITED.has(fileKindOf(name).id);
}
