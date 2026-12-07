import { CalendarBlank } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { fmtFullStamp, fmtRelativeDay, sqliteUtcToMs } from "@/lib/format/format";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import type { PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import { ProjectPicker } from "../nav/ProjectPicker";
import { ProjectIcon } from "../icons/ProjectIcon";
import { TagList } from "../tags/TagList";
import { TagPicker } from "../tags/TagPicker";
import { DUE_TONE, TaskSubject } from "../tasks/TaskMarks";
import { DatePicker } from "../fields/DatePicker";
import { dueLabel } from "@/lib/format/dueLabel";
import { projectLabel } from "../tasks/universalTasks";

/** A cell's `PropertyButton` fills its column, pulled left by its own padding
 *  so its text lines up under the header; above the row's stretched link. */
const CELL = "relative z-[1] -ml-1.5 w-[calc(100%+0.375rem)] max-w-none";

/** A row's pickers, each opened by its key on the focused row (`TasksTable`). */
export type PickerKind = "status" | "tags" | "project" | "due";

export interface CellActions {
  /** A column id from the task's own board. */
  onMove: (task: DbTaskWithProject, columnId: string) => void;
  /** `null` unfiles. Top-level tasks only. */
  onRefile: (task: DbTaskWithProject, projectId: number | null) => void;
  onTags: (task: DbTaskWithProject, tagIds: number[]) => void;
  onCreateTag: (name: string) => Promise<DbTaskTag>;
  /** An ISO instant, or null to remove the due date. */
  onDue: (task: DbTaskWithProject, dueAt: string | null) => void;
}

export function TagsCell({
  task,
  tags,
  tagById,
  onTags,
  onCreateTag,
  placement,
}: {
  task: DbTaskWithProject;
  tags: DbTaskTag[];
  tagById: Map<number, DbTaskTag>;
  placement?: PropertyMenuPlacement;
} & Pick<CellActions, "onTags" | "onCreateTag">) {
  const empty = !task.tag_ids.some((id) => tagById.has(id));
  return (
    <TagPicker {...placement} tags={tags} value={task.tag_ids} onChange={(ids) => onTags(task, ids)} onCreate={onCreateTag}>
      <PropertyButton aria-label="Change tags" empty={empty} placeholder="+ Tag" className={CELL}>
        <TagList tagIds={task.tag_ids} byId={tagById} max={2} />
      </PropertyButton>
    </TagPicker>
  );
}

export function ProjectCell({
  task,
  projects,
  onRefile,
  placement,
}: {
  task: DbTaskWithProject;
  projects: DbProject[];
  placement?: PropertyMenuPlacement;
} & Pick<CellActions, "onRefile">) {
  const filed = task.project_id != null;
  const icon = filed ? (
    <ProjectIcon project={{ id: task.project_id!, subject_code: task.project_subject_code }} size={14} />
  ) : null;
  // Gated on `parent_id`, not on the parent being in this list:
  // `refileTask` refuses any subtask, which lives in its parent's project.
  if (task.parent_id != null) {
    return (
      <span className="flex h-7 min-w-0 items-center gap-1.5 text-[12.5px] text-foreground">
        {icon}
        {filed && <span className="min-w-0 truncate">{projectLabel(task)}</span>}
      </span>
    );
  }
  return (
    <ProjectPicker {...placement} projects={projects} value={task.project_id} onPick={(projectId) => onRefile(task, projectId)}>
      <PropertyButton aria-label="Change project" empty={!filed} placeholder="No project" icon={icon} className={CELL}>
        {projectLabel(task)}
      </PropertyButton>
    </ProjectPicker>
  );
}

export function SubjectCell({ task }: { task: DbTaskWithProject }) {
  if (task.project_id == null) return <span />;
  return (
    <span className="flex min-w-0">
      <TaskSubject code={task.project_subject_code} />
    </span>
  );
}

/**
 * Through `dueLabel`: red past due, amber within a week; a done task's date
 * is muted. The narrow grid (under 46rem of table) drops the clock time,
 * which the `title` keeps.
 */
export function DueCell({ task, now, onDue, placement }: {
  task: DbTaskWithProject;
  now: Date;
  placement?: PropertyMenuPlacement;
} & Pick<CellActions, "onDue">) {
  const ms = sqliteUtcToMs(task.due_at);
  const label = ms == null ? null : dueLabel(ms, now);
  const short = ms == null ? null : dueLabel(ms, now, { time: false }).text;
  const tone = label ? (task.done_at ? "text-muted-foreground" : DUE_TONE[label.tone]) : undefined;
  return (
    <DatePicker
      {...placement}
      kind="due"
      value={task.due_at}
      other={task.starts_at}
      onCommit={(dueAt) => onDue(task, dueAt)}
      trigger={
        <PropertyButton
          aria-label={`Due date: ${label?.text ?? "not set"}`}
          title={ms == null ? undefined : fmtFullStamp(ms)}
          empty={label == null}
          placeholder="Set due"
          icon={<CalendarBlank size={14} className={tone ?? "text-muted-foreground"} />}
          className={cn(CELL, tone)}
        >
          {label && short !== label.text ? (
            <>
              <span className="@max-[46rem]/task-table:hidden">{label.text}</span>
              <span className="hidden @max-[46rem]/task-table:inline">{short}</span>
            </>
          ) : label?.text}
        </PropertyButton>
      }
    />
  );
}

/** A SQLite timestamp as "Today", "Yesterday", a weekday or a date. */
export function StampCell({ value, now, className }: { value: string; now: Date; className?: string }) {
  const ms = sqliteUtcToMs(value);
  if (ms == null) return <span className={cn("text-[12.5px] text-muted-foreground/50", className)}>—</span>;
  return (
    <span title={fmtFullStamp(ms)} className={cn("truncate text-[12.5px] tabular-nums text-muted-foreground", className)}>
      {fmtRelativeDay(ms, now)}
    </span>
  );
}
