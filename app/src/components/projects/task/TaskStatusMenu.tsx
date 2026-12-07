import type { ReactElement } from "react";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import { boardOf, type DbProject } from "@/lib/planning/projects";
import { statusItems } from "../board/StatusPill";

/**
 * The Status picker (`S`) over a board's columns, numbered, opened by any
 * `trigger`: the task page's Status property and each subtask's glyph. Callers
 * write through `moveTask`, the only writer that keeps `done_at` in step.
 */
export function TaskStatusMenu({
  project,
  columnId,
  onPick,
  trigger,
  ...placement
}: {
  /** Its board; `null` for an unfiled task (default board). */
  project: Pick<DbProject, "columns"> | null;
  columnId: string;
  onPick: (columnId: string) => void;
  trigger: ReactElement;
} & PropertyMenuPlacement) {
  const columns = boardOf(project);
  return (
    <PropertyMenu
      {...placement}
      trigger={trigger}
      placeholder="Change status…"
      label="Statuses"
      shortcut="S"
      numbered
      items={statusItems(columns)}
      value={columns.some((c) => c.id === columnId) ? columnId : null}
      onPick={onPick}
    />
  );
}
