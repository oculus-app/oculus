import type { ArchiveEntry } from "./commands";

/**
 * An archive's flat listing as the folder tree its viewer draws, Drive's
 * way: folders first, then files, each by name as people read numbers
 * ("lab2" before "lab10"); a folder opens in place, its contents one step
 * further in. A folder no entry names (`a/b.py` with no `a/`) is made, so
 * the tree is whole whatever the listing holds.
 */

export interface ArchiveNode {
  name: string;
  /** The entry's path in the archive: what `archive_extract` takes. */
  path: string;
  dir: boolean;
  size: number;
  modified: number | null;
  children: ArchiveNode[];
}

export interface ArchiveRow {
  node: ArchiveNode;
  depth: number;
  open: boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function sortNodes(nodes: ArchiveNode[]): void {
  nodes.sort((a, b) => (a.dir === b.dir ? collator.compare(a.name, b.name) : a.dir ? -1 : 1));
  for (const node of nodes) if (node.children.length) sortNodes(node.children);
}

export function archiveTree(entries: readonly ArchiveEntry[]): ArchiveNode[] {
  const roots: ArchiveNode[] = [];
  const folders = new Map<string, ArchiveNode>();
  const folder = (path: string): ArchiveNode[] => {
    if (!path) return roots;
    const known = folders.get(path);
    if (known) return known.children;
    const cut = path.lastIndexOf("/");
    const node: ArchiveNode = { name: path.slice(cut + 1), path, dir: true, size: 0, modified: null, children: [] };
    folders.set(path, node);
    folder(cut < 0 ? "" : path.slice(0, cut)).push(node);
    return node.children;
  };
  for (const entry of entries) {
    const path = entry.path.replace(/\/+$/, "");
    if (!path) continue;
    if (entry.dir) {
      folder(path);
      const node = folders.get(path)!;
      node.modified = entry.modified;
      continue;
    }
    const cut = path.lastIndexOf("/");
    folder(cut < 0 ? "" : path.slice(0, cut)).push({
      name: path.slice(cut + 1),
      path,
      dir: false,
      size: entry.size,
      modified: entry.modified,
      children: [],
    });
  }
  sortNodes(roots);
  return roots;
}

/** The rows on screen: every top-level entry, and the contents of each
 *  folder in `open` whose parents are open too. */
export function archiveRows(tree: readonly ArchiveNode[], open: ReadonlySet<string>): ArchiveRow[] {
  const rows: ArchiveRow[] = [];
  const walk = (nodes: readonly ArchiveNode[], depth: number) => {
    for (const node of nodes) {
      const isOpen = node.dir && open.has(node.path);
      rows.push({ node, depth, open: isOpen });
      if (isOpen) walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return rows;
}

/** `open` with `path` opened or closed. */
export function toggleFolder(open: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(open);
  if (!next.delete(path)) next.add(path);
  return next;
}

/** What the archive holds, counted as Drive counts a folder: its files. */
export const fileCount = (entries: readonly ArchiveEntry[]): number => entries.filter((e) => !e.dir).length;

/** The one line that says what the listing leaves out or can't open. */
export function listingNote({ truncated, refused, unsupported }: { truncated: boolean; refused: number; unsupported: string | null }): string | null {
  const parts: string[] = [];
  if (unsupported) parts.push(unsupported);
  if (truncated) parts.push("Only the first 10,000 entries are listed.");
  if (refused) {
    parts.push(
      refused === 1
        ? "1 entry is left out: its name points outside the archive."
        : `${refused} entries are left out: their names point outside the archive.`,
    );
  }
  return parts.length ? parts.join(" ") : null;
}
