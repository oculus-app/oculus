import { FolderSimpleDashed } from "@phosphor-icons/react";
import { ProjectPicker } from "@/components/projects/nav/ProjectPicker";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import type { TaskTags as Registry } from "@/hooks/data/useTaskTags";
import { boardOf, type DbProject, type DbProjectTask } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";
import { ProjectIcon } from "../icons/ProjectIcon";
import { columnVariant } from "../tasks/columnVariant";
import { TaskGlyph, TaskSubject } from "../tasks/TaskMarks";
import { EstimatePill } from "./EstimatePill";
import { TaskDatePill } from "./TaskDatePill";
import { TaskStatusMenu } from "./TaskStatusMenu";
import { TaskTags } from "./TaskTags";

export type PropertiesLayout = "pills" | "column";

const HEADING = "mx-1.5 mb-1.5 text-[11.5px] text-muted-foreground";

/**
 * The task's properties, each a {@link PropertyButton} opening its picker:
 * Status, Project (read-only on a subtask), Subject (read-only, the
 * project's), Due, Start, Estimate, then Tags. One set of controls in two
 * layouts: `column` is the wide page's right column of labelled rows, `pills`
 * the wrapping row above the body in a narrow pane. Status writes through
 * `onMove` (only `moveTask` keeps `done_at` in step with the column);
 * everything else through `onRefile` or `onPatch`.
 */
export function TaskProperties({
  layout,
  task,
  project,
  projects,
  tags,
  onMove,
  onRefile,
  onPatch,
}: {
  layout: PropertiesLayout;
  task: DbProjectTask;
  /** `null` on an unfiled task. */
  project: DbProject | null;
  projects: DbProject[];
  tags: Pick<Registry, "tags" | "byId">;
  onMove: (columnId: string) => void;
  onRefile: (projectId: number | null) => void;
  onPatch: (patch: {
    dueAt?: string | null;
    startsAt?: string | null;
    estimateMinutes?: number | null;
    tagIds?: number[];
  }) => void;
}) {
  const column = layout === "column";
  const size = column ? "row" : "compact";
  // In the column a menu hangs from the row's right edge, so it reaches past
  // the hairline as little as it can and leaves the subtasks' dates readable.
  const align = column ? "end" : "start";
  const board = boardOf(project);
  const status = board.find((c) => c.id === task.column_id);
  const subtask = task.parent_id != null;
  const projectName = project?.name ?? "No project";
  const projectIcon = project
    ? <ProjectIcon project={project} size={14} />
    : <FolderSimpleDashed size={14} className="text-muted-foreground" />;
  const pill = !column && "shrink-0";

  const properties = (
    <>
      <TaskStatusMenu
        project={project}
        columnId={task.column_id}
        onPick={onMove}
        align={align}
        trigger={
          <PropertyButton
            size={size}
            label="Status"
            aria-label={`Status: ${status?.name ?? task.column_id}`}
            icon={<TaskGlyph variant={columnVariant(board, task.column_id)} size={14} />}
            className={cn(pill)}
          >
            {status?.name ?? task.column_id}
          </PropertyButton>
        }
      />

      {/* `refileTask` refuses to move a subtask on its own, so for one this is
          a readout, not a picker. */}
      {subtask ? (
        <PropertyButton
          size={size}
          label="Project"
          disabled
          title="A subtask stays in its parent's project"
          aria-label={`Project: ${projectName}`}
          icon={projectIcon}
          className={cn(pill, "text-muted-foreground")}
        >
          {projectName}
        </PropertyButton>
      ) : (
        <ProjectPicker projects={projects} value={task.project_id} onPick={onRefile} align={align}>
          <PropertyButton
            size={size}
            label="Project"
            aria-label={`Project: ${projectName}`}
            icon={projectIcon}
            className={cn(pill, !project && "text-muted-foreground")}
          >
            {projectName}
          </PropertyButton>
        </ProjectPicker>
      )}

      {/* A task has no subject of its own; the pill row leaves it out while unfiled. */}
      {(column || project) && (
        <PropertyButton
          size={size}
          label="Subject"
          disabled
          title="A task's subject is its project's"
          aria-label={`Subject: ${project ? project.subject_code ?? "Personal" : "none"}`}
          className={cn(pill)}
        >
          <TaskSubject code={project?.subject_code ?? null} unfiled={!project} />
        </PropertyButton>
      )}

      <TaskDatePill task={task} kind="due" size={size} align={align} onCommit={(dueAt) => onPatch({ dueAt })} />
      <TaskDatePill task={task} kind="start" size={size} align={align} onCommit={(startsAt) => onPatch({ startsAt })} />
      <EstimatePill
        minutes={task.estimate_minutes}
        size={size}
        align={align}
        onCommit={(estimateMinutes) => onPatch({ estimateMinutes })}
      />
    </>
  );

  const tagList = (
    <TaskTags task={task} registry={tags} align={align} labelled={!column} onChange={(tagIds) => onPatch({ tagIds })} />
  );

  if (column) {
    return (
      <div role="group" aria-label="Properties">
        <h2 className={cn(HEADING, "mt-0.5")}>Properties</h2>
        <div className="flex flex-col">{properties}</div>
        <h2 className={cn(HEADING, "mt-[18px]")}>Tags</h2>
        <div className="flex flex-wrap items-center gap-1.5 px-1.5">{tagList}</div>
      </div>
    );
  }
  return (
    <div role="group" aria-label="Properties" className="-mx-1.5 mt-3 flex flex-wrap items-center gap-x-0.5 gap-y-1">
      {properties}
      <span className="flex flex-wrap items-center gap-1.5 px-1.5">{tagList}</span>
    </div>
  );
}
