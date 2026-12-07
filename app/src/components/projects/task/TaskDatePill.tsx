import { CalendarBlank, Flag } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { dueLabel } from "@/lib/format/dueLabel";
import type { DbProjectTask } from "@/lib/planning/projects";
import { DatePicker } from "../fields/DatePicker";
import { storedDate } from "../fields/DateTimePanel";
import { PILL } from "../fields/pill";
import { DUE_TONE } from "../tasks/TaskMarks";

/**
 * The task page's Due or Start pill and its {@link DatePicker}. Both read
 * through `dueLabel`; a due date takes its urgency colour until the task is
 * done.
 */
export function TaskDatePill({
  task,
  kind,
  onCommit,
}: {
  task: DbProjectTask;
  kind: "due" | "start";
  onCommit: (iso: string | null) => void;
}) {
  const value = kind === "due" ? task.due_at : task.starts_at;
  const current = storedDate(value).current;
  const label = current ? dueLabel(current.getTime()) : null;
  const name = kind === "due" ? "Due date" : "Start date";
  const Glyph = kind === "due" ? Flag : CalendarBlank;
  return (
    <DatePicker
      kind={kind}
      value={value}
      other={kind === "due" ? task.starts_at : task.due_at}
      onCommit={onCommit}
      trigger={
        <button
          type="button"
          title={name}
          aria-label={`${name}: ${label?.text ?? "not set"}`}
          className={cn(
            PILL,
            !label
              ? "text-muted-foreground"
              : kind === "due" && !task.done_at
                ? DUE_TONE[label.tone]
                : task.done_at
                  ? "text-muted-foreground"
                  : "text-foreground",
          )}
        >
          <Glyph size={13} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{label?.text ?? (kind === "due" ? "Due date" : "Start")}</span>
        </button>
      }
    />
  );
}
