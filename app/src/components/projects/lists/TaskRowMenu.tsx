import { ArrowSquareOut, ArrowSquareUpRight, CalendarBlank, Circle, Cube, SidebarSimple, Tag, Trash } from "@phosphor-icons/react";
import { ContextMenuItem, ContextMenuNote, ContextMenuSeparator } from "@/components/ui/context-menu";
import { shortcut } from "@/lib/platform";
import type { PickerKind } from "./TaskCells";

/** What a right-click landed on: one row alone, or the selection it is part of. */
export interface RowMenuTarget {
  /** Tasks the property items and Delete act on. */
  count: number;
  /** The row is part of the selection, so the menu acts on all of it. */
  selection: boolean;
  /** A faded parent shown only to place its children: it only opens. */
  context: boolean;
  /** No Project item: every target is a sub-task, which lives in its parent's project. */
  noProject: boolean;
}

/**
 * A task row's right-click menu: Open, Open beside, Open in new tab for one
 * task, then its Status, Tags, Project and Due pickers (the same pickers a
 * key opens, placed by the row) and Delete. On a selected row the pickers
 * and Delete act on the whole selection, and the Open items leave.
 */
export function TaskRowMenu({ target, onOpen, onBeside, onNewTab, onPick, onDelete }: {
  target: RowMenuTarget;
  onOpen: () => void;
  onBeside: () => void;
  onNewTab: () => void;
  onPick: (kind: PickerKind) => void;
  onDelete: () => void;
}) {
  const many = target.selection && target.count > 1;
  return (
    <>
      {many ? (
        <ContextMenuNote>{target.count} selected tasks</ContextMenuNote>
      ) : (
        <>
          <ContextMenuItem icon={<ArrowSquareUpRight size={14} />} hint={shortcut("enter")} onSelect={onOpen}>Open</ContextMenuItem>
          <ContextMenuItem icon={<SidebarSimple size={14} />} hint="Space" onSelect={onBeside}>Open beside</ContextMenuItem>
          <ContextMenuItem icon={<ArrowSquareOut size={14} />} hint={shortcut("mod+enter")} onSelect={onNewTab}>Open in new tab</ContextMenuItem>
        </>
      )}
      {!target.context && (
        <>
          {!many && <ContextMenuSeparator />}
          <ContextMenuItem icon={<Circle size={14} />} hint="S" onSelect={() => onPick("status")}>Status…</ContextMenuItem>
          <ContextMenuItem icon={<Tag size={14} />} hint="L" onSelect={() => onPick("tags")}>Tags…</ContextMenuItem>
          {!target.noProject && (
            <ContextMenuItem icon={<Cube size={14} />} hint={shortcut("shift+p")} onSelect={() => onPick("project")}>Project…</ContextMenuItem>
          )}
          <ContextMenuItem icon={<CalendarBlank size={14} />} hint={shortcut("shift+d")} onSelect={() => onPick("due")}>Due date…</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem icon={<Trash size={14} />} destructive onSelect={onDelete}>
            {many ? `Delete ${target.count} tasks…` : "Delete…"}
          </ContextMenuItem>
        </>
      )}
    </>
  );
}
