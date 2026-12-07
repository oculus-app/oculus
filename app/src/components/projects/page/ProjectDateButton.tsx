import { CalendarBlank, Flag } from "@phosphor-icons/react";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { dueLabel } from "@/lib/format/dueLabel";
import type { DbProject } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";
import { DatePicker } from "../fields/DatePicker";
import { storedDate } from "../fields/DateTimePanel";
import { DUE_TONE } from "../tasks/TaskMarks";

/**
 * A project's Due or Start button and its {@link DatePicker}, the pair kept
 * in order (a due date after the start). Both read through `dueLabel`; Due
 * takes its urgency colour unless `quiet` (a Complete or Archived project).
 */
export function ProjectDateButton({ project, kind, quiet, onCommit }: {
  project: DbProject;
  kind: "due" | "start";
  quiet: boolean;
  onCommit: (iso: string | null) => void;
}) {
  const value = kind === "due" ? project.due_at : project.starts_at;
  const current = storedDate(value).current;
  const label = current ? dueLabel(current.getTime()) : null;
  const name = kind === "due" ? "Due date" : "Start date";
  const Glyph = kind === "due" ? Flag : CalendarBlank;
  return (
    <DatePicker
      kind={kind}
      value={value}
      other={kind === "due" ? project.starts_at : project.due_at}
      onCommit={onCommit}
      trigger={
        <PropertyButton
          title={name}
          aria-label={`${name}: ${label?.text ?? "not set"}`}
          icon={<Glyph size={14} className="text-muted-foreground" />}
          className={cn(!label || quiet ? "text-muted-foreground" : kind === "due" ? DUE_TONE[label.tone] : undefined)}
        >
          {label?.text ?? (kind === "due" ? "Due date" : "Start date")}
        </PropertyButton>
      }
    />
  );
}
