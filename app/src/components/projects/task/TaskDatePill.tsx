import { CalendarBlank, Flag } from "@phosphor-icons/react";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import type { PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import { dueLabel } from "@/lib/format/dueLabel";
import type { DbProjectTask } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";
import { DatePicker } from "../fields/DatePicker";
import { storedDate } from "../fields/DateTimePanel";
import { DUE_TONE } from "../tasks/TaskMarks";

/**
 * A task's Due or Start as a {@link PropertyButton} opening its
 * {@link DatePicker}: a properties-column `row` or a `compact` pill. Both read
 * through `dueLabel`; a due date takes its urgency colour until the task is
 * done. An empty one says "Set due" / "Set start" in muted text, or, when
 * `quiet` (a subtask row), only on hover.
 */
export function TaskDatePill({
  task,
  kind,
  size = "compact",
  quiet = false,
  onCommit,
  side,
  align,
}: {
  task: Pick<DbProjectTask, "due_at" | "starts_at" | "done_at">;
  kind: "due" | "start";
  size?: "compact" | "row";
  quiet?: boolean;
  onCommit: (iso: string | null) => void;
} & Pick<PropertyMenuPlacement, "side" | "align">) {
  const value = kind === "due" ? task.due_at : task.starts_at;
  const current = storedDate(value).current;
  const label = current ? dueLabel(current.getTime()) : null;
  const name = kind === "due" ? "Due date" : "Start date";
  const Glyph = kind === "due" ? Flag : CalendarBlank;
  const placeholder = kind === "due" ? "Set due" : "Set start";
  const tone = !label || task.done_at
    ? "text-muted-foreground"
    : kind === "due" ? DUE_TONE[label.tone] : "text-foreground";
  return (
    <DatePicker
      kind={kind}
      value={value}
      other={kind === "due" ? task.starts_at : task.due_at}
      onCommit={onCommit}
      side={side}
      align={align}
      trigger={
        <PropertyButton
          size={size}
          label={kind === "due" ? "Due" : "Start"}
          aria-label={`${name}: ${label?.text ?? "not set"}`}
          icon={<Glyph size={14} className={label && kind === "due" ? undefined : "text-muted-foreground"} />}
          empty={quiet && !label}
          placeholder={placeholder}
          className={cn(size === "compact" && "shrink-0", tone)}
        >
          {label?.text ?? placeholder}
        </PropertyButton>
      }
    />
  );
}
