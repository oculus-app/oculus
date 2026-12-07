import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { DropdownMenu } from "radix-ui";
import { DotsThree, Trash, X } from "@phosphor-icons/react";
import { PickerKeys, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import { usePresence } from "@/hooks/ui/usePresence";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";
import type { TaskActions } from "../tasks/useTaskActions";
import { BulkDue, BulkProject, BulkStatus, BulkTags } from "./BulkPickers";
import type { PickerKind } from "./TaskCells";

/** The bar's open picker: by its own button, or by `anchor` (a row the
 *  context menu was opened on). */
export interface BarPicker {
  kind: PickerKind;
  anchor?: HTMLElement | null;
}

/** The room the list keeps under its last row while the bar shows. */
export const BAR_CLEARANCE = "h-[84px]";

const SEP = <span aria-hidden className="mx-1.5 h-5 w-px shrink-0 bg-border" />;

/**
 * The selection's bar: a 44px pill at the bottom centre of the list's pane,
 * `3 selected ×`, the Status, Tags, Project and Due pickers (opening above
 * it), and `···` with Delete. It springs in and out with `popup-motion`. A
 * failed write, or the tasks a pick passed over, is said on a line inside it,
 * never in a toast. docs/projects.md#selection-and-the-bar.
 */
export function SelectionBar({
  tasks,
  projects,
  projectById,
  tags,
  actions,
  picker,
  onPicker,
  onClear,
  onDelete,
}: {
  /** The selected tasks; empty hides the bar. */
  tasks: DbTaskWithProject[];
  projects: DbProject[];
  projectById: Map<number, DbProject>;
  tags: DbTaskTag[];
  actions: TaskActions;
  picker: BarPicker | null;
  onPicker: (picker: BarPicker | null) => void;
  onClear: () => void;
  onDelete: () => void;
}) {
  const { mounted, state } = usePresence(tasks.length > 0);
  // The bar keeps saying what it held while it leaves.
  const last = useRef(tasks);
  if (tasks.length > 0) last.current = tasks;
  const shown = tasks.length > 0 ? tasks : last.current;
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    if (tasks.length === 0) setNotice(null);
  }, [tasks.length]);

  const anchor = useMemo(() => ({ current: picker?.anchor ?? null }), [picker?.anchor]);
  const placement = (kind: PickerKind): PropertyMenuPlacement => {
    const own = picker?.kind === kind;
    return {
      open: own,
      onOpenChange: (open) => onPicker(open ? { kind } : null),
      anchor: own && picker?.anchor ? anchor : undefined,
      side: own && picker?.anchor ? "bottom" : "top",
      align: "start",
    };
  };

  const run = (write: () => Promise<void>, skipped?: string) => {
    setNotice(skipped ? { text: skipped, error: false } : null);
    write().catch((e) => setNotice({ text: e instanceof Error ? e.message : String(e), error: true }));
  };

  if (!mounted) return null;
  const n = shown.length;
  const common = { tasks: shown, actions, run, footer: <PickerKeys pick={`set for ${n} ${n === 1 ? "task" : "tasks"}`} /> };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4 @max-[64rem]/dockpane:pr-[68px]">
      <div
        data-state={state}
        style={{ "--popup-origin": "bottom center" } as CSSProperties}
        className="popup-motion pointer-events-auto flex max-w-full flex-col rounded-[22px] border border-border bg-popover text-popover-foreground shadow-lg"
      >
        {notice && (
          <p
            role={notice.error ? "alert" : "status"}
            title={notice.text}
            className={cn("truncate px-4 pt-2 text-[12px]", notice.error ? "text-destructive" : "text-muted-foreground")}
          >
            {notice.text}
          </p>
        )}
        <div role="toolbar" aria-label="Selected tasks" className="flex h-11 min-w-0 items-center gap-0.5 pr-1.5 pl-4">
          <span className="shrink-0 text-[13px] whitespace-nowrap tabular-nums">
            <span className="font-semibold">{n}</span> selected
          </span>
          <button
            type="button"
            aria-label="Clear selection"
            title="Clear selection (esc)"
            onClick={onClear}
            className="ml-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-surface hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X size={13} />
          </button>
          {SEP}
          <BulkStatus {...common} placement={placement("status")} projectById={projectById} />
          <BulkTags {...common} placement={placement("tags")} tags={tags} />
          <BulkProject {...common} placement={placement("project")} projects={projects} />
          <BulkDue {...common} placement={placement("due")} />
          {SEP}
          <MoreMenu onDelete={onDelete} />
        </div>
      </div>
    </div>
  );
}

function MoreMenu({ onDelete }: { onDelete: () => void }) {
  return (
    // Not modal, as `RowMenu`: a modal menu leaves WebKit's hover stuck after it closes.
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="More actions"
          title="More"
          className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-surface hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-surface"
        >
          <DotsThree size={16} weight="bold" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="popup-motion z-50 min-w-40 rounded-xl border border-border-subtle bg-popover p-1 text-popover-foreground shadow-lg outline-none"
          // Delete opens a dialog that takes focus; the trigger must not take it back.
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <DropdownMenu.Item
            onSelect={onDelete}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] text-destructive outline-none data-highlighted:bg-destructive/10"
          >
            <Trash size={14} />
            Delete…
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
