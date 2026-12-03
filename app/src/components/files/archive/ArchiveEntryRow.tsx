import { CaretDown, CaretRight, CircleNotch, FolderSimple } from "@phosphor-icons/react";
import { fileKindTone } from "@/components/drive/content/ItemIcon";
import { LeavesOculus } from "@/components/files/LeavesOculus";
import type { ArchiveNode, ArchiveRow } from "@/lib/archive/tree";
import { fileIconFor } from "@/lib/files/fileTypes";
import { fileKindOf } from "@/lib/files/kinds";
import { fmtRelativeDay, fmtSize } from "@/lib/format/format";
import { cn } from "@/lib/utils";

/** The archive table's columns: Drive's list grammar, Modified dropped in a
 *  narrow pane (the viewer is an `@container`). */
export const ARCHIVE_COLS =
  "grid grid-cols-[minmax(0,1fr)_72px] @[30rem]:grid-cols-[minmax(0,1fr)_96px_72px] items-center gap-3 px-5";

/** One level of the tree: as wide as the caret and its gap. */
const INDENT = 18;

/**
 * An entry as a Drive row: a folder's caret (two glyphs, never rotating)
 * and filled folder, or a file's kind glyph in its colour with ↗ when no
 * viewer of Oculus's opens it; the day it changed and its size, muted and
 * in tabular figures. A spinner while the entry is being written out.
 */
export function ArchiveEntryRow({
  row,
  busy,
  onOpen,
}: {
  row: ArchiveRow;
  busy: boolean;
  onOpen: (node: ArchiveNode, newTab: boolean) => void;
}) {
  const { node, depth, open } = row;
  const Caret = open ? CaretDown : CaretRight;
  const Icon = node.dir ? FolderSimple : fileIconFor(node.name);
  return (
    <button
      type="button"
      role="treeitem"
      aria-expanded={node.dir ? open : undefined}
      aria-level={depth + 1}
      data-tab-skip
      onClick={(e) => onOpen(node, !node.dir && (e.metaKey || e.ctrlKey))}
      onAuxClick={(e) => e.button === 1 && !node.dir && onOpen(node, true)}
      className={cn(
        ARCHIVE_COLS,
        "w-full cursor-default py-2 text-left outline-none transition-[background-color] duration-100 hover:bg-surface/60 focus-visible:bg-surface/60",
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5" style={{ paddingLeft: depth * INDENT }}>
        <span className="flex w-3 shrink-0 justify-center text-muted-foreground">
          {node.dir && <Caret size={11} aria-hidden />}
        </span>
        <Icon
          size={15}
          weight={node.dir || fileKindOf(node.name).id === "pdf" ? "fill" : "regular"}
          className={cn("shrink-0", node.dir ? "text-muted-foreground" : fileKindTone(node.name))}
          aria-hidden
        />
        <span className="flex min-w-0 flex-1 items-center gap-1 text-[12.5px] text-foreground">
          <span className="min-w-0 truncate" title={node.name}>
            {node.name}
          </span>
          {!node.dir && <LeavesOculus name={node.name} />}
        </span>
        {busy && <CircleNotch size={13} className="shrink-0 animate-spin text-muted-foreground" aria-label="Opening" />}
      </span>
      <span className="hidden text-right text-[11.5px] text-muted-foreground tabular-nums @[30rem]:block">
        {node.modified != null ? fmtRelativeDay(node.modified) : ""}
      </span>
      <span className="text-right text-[11.5px] text-muted-foreground tabular-nums">{node.dir ? "" : fmtSize(node.size)}</span>
    </button>
  );
}
