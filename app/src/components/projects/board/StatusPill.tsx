import { cn } from "@/lib/utils";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import { boardOf, type DbProject, type ProjectColumn } from "@/lib/planning/projects";
import { columnVariant, type ColumnVariant } from "../tasks/columnVariant";
import { TaskGlyph } from "../tasks/TaskMarks";

const PILL_CLASS: Record<ColumnVariant, string> = {
  backlog: "border-border bg-transparent text-muted-foreground",
  todo: "border-border bg-secondary text-foreground",
  doing: "border-brand/25 bg-brand-muted text-brand",
  done: "border-success/20 bg-success/15 text-success",
  canceled: "border-border bg-secondary/60 text-muted-foreground",
};

/** A column pill's tint, by {@link columnVariant}, so it agrees with the glyph.
 *  An unknown column is painted destructive. */
function columnPillClass(columns: ProjectColumn[], columnId: string): string {
  const variant = columnVariant(columns, columnId);
  return variant ? PILL_CLASS[variant] : "border-destructive/20 bg-destructive/10 text-destructive";
}

/** A board's columns as Status picker rows, in board order, each with its variant's glyph. */
export function statusItems(columns: readonly ProjectColumn[]): PickerItem[] {
  return columns.map((c) => ({
    id: c.id,
    label: c.name,
    icon: <TaskGlyph variant={columnVariant(columns, c.id)} size={14} />,
  }));
}

/**
 * A task's column as an editable pill, opening the Status picker (`S`): the
 * board's columns, numbered. Callers write through `moveTask`, never
 * `updateTask`: only `moveTask` keeps `done_at` in step with the column.
 */
export function StatusPill({
  project,
  columnId,
  onPick,
  glyphOnly = false,
  dot = false,
  className,
  ...placement
}: {
  /** Its board; `null` for an unfiled task (default board). */
  project: Pick<DbProject, "columns"> | null;
  columnId: string;
  onPick: (columnId: string) => void;
  /** Only the clickable status glyph, for the table's Name cell. */
  glyphOnly?: boolean;
  /** A leading dot in the pill's own colour, for the task page's larger pill. */
  dot?: boolean;
  className?: string;
} & PropertyMenuPlacement) {
  const columns = boardOf(project);
  const column = columns.find((c) => c.id === columnId) ?? null;

  return (
    <PropertyMenu
      {...placement}
      trigger={
        <button
          type="button"
          aria-label="Change status"
          title={column?.name ?? columnId}
          className={cn(
            "inline-flex max-w-full shrink-0 cursor-pointer items-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            glyphOnly
              ? "size-5 justify-center rounded-full transition-colors hover:bg-accent"
              : "rounded-full border px-2 py-0.5 text-[11px] font-medium transition-opacity will-change-[opacity] hover:opacity-80",
            !glyphOnly && columnPillClass(columns, columnId),
            className,
          )}
        >
          {glyphOnly ? (
            <TaskGlyph variant={columnVariant(columns, columnId)} size={15} />
          ) : (
            <>
              {dot && <span aria-hidden className="mr-1.5 size-2 shrink-0 rounded-full bg-current" />}
              <span className="truncate">{column?.name ?? columnId}</span>
            </>
          )}
        </button>
      }
      placeholder="Change status…"
      label="Statuses"
      shortcut="S"
      numbered
      items={statusItems(columns)}
      value={column ? columnId : null}
      onPick={onPick}
    />
  );
}
