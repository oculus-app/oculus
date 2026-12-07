import { useRef, type CSSProperties, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { CheckSquare, Square } from "@phosphor-icons/react";
import { isMac } from "@/lib/platform";
import { cn } from "@/lib/utils";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import { taskHref } from "../nav/taskHref";
import { StatusPill } from "../board/StatusPill";
import { DatePicker } from "../fields/DatePicker";
import { ProjectPicker } from "../nav/ProjectPicker";
import { TagPicker } from "../tags/TagPicker";
import { taskVariant } from "../tasks/columnVariant";
import { SubtaskProgressIndicator } from "../tasks/SubtaskProgressIndicator";
import type { SubtaskProgress } from "../tasks/taskTree";
import { AgentMark, TaskGlyph } from "../tasks/TaskMarks";
import { projectOf } from "../tasks/universalTasks";
import type { PropertyId } from "../display/settings";
import { COLUMNS } from "./tasksColumns";
import { PendingMark } from "../dock/PendingMark";
import {
  DueCell,
  ProjectCell,
  StampCell,
  SubjectCell,
  TagsCell,
  type CellActions,
  type PickerKind,
} from "./TaskCells";

/** A subtask's connector: a hairline down from its parent's glyph and across
 *  to its own; the last child's stops halfway. */
function TreeLine({ last }: { last: boolean }) {
  return (
    <span aria-hidden className={cn(
      "relative ml-[9px] w-3 shrink-0 self-stretch",
      "before:absolute before:-top-px before:left-0 before:border-l before:border-border",
      "after:absolute after:top-1/2 after:left-0 after:w-[9px] after:border-t after:border-border",
      last ? "before:h-[calc(50%+1px)]" : "before:-bottom-px",
    )} />
  );
}

/**
 * One task as a 38px table row: Name (status glyph, title, agent mark,
 * subtask progress), then a cell per shown property. The title is the row's
 * link and stretches over it; the glyph and cells are buttons beside it,
 * never inside. A `context` row is a parent shown only to place its
 * children: faded, its cells empty, still a link.
 *
 * `focused` draws the list's focus: an inset brand bar and a `surface` fill,
 * neither moving the content. Its pickers are opened by the table (`picker`),
 * by a click or a key; one whose column is hidden is placed by the row.
 *
 * With `select` the row starts with a full-height left selection zone (the
 * Tasks list) spanning from the row's left edge up to the status glyph: the
 * box shows on hover or focus and stays, filled, while selected, which also
 * tints the row `brand`. ⇧-click anywhere on the row selects the range from
 * the anchor, and ⌘-click (Ctrl elsewhere) toggles the row without opening it
 * or opening a picker. Context parent rows are selectable the same way.
 */
export function TaskRow({
  task,
  listKey,
  focused = false,
  onFocusRow,
  picker,
  onPicker,
  context = false,
  indent = 0,
  tree,
  progress,
  fold,
  properties,
  cols,
  colsStyle,
  now,
  projects,
  projectById,
  tags,
  tagById,
  actions,
  select,
}: {
  task: DbTaskWithProject;
  /** The row's `data-list-key`, by which the table finds it. */
  listKey?: string;
  focused?: boolean;
  /** A click on the row: its blank area or a cell. */
  onFocusRow?: () => void;
  /** The picker open on this row; `onRow` places it by the row. */
  picker?: { kind: PickerKind; onRow: boolean } | null;
  onPicker?: (kind: PickerKind | null) => void;
  context?: boolean;
  /** The Name cell's left inset, px. */
  indent?: number;
  /** Set on a subtask drawn under its parent. */
  tree?: "mid" | "last";
  /** Every subtask's progress, filtered or not. */
  progress?: SubtaskProgress;
  /** The progress ring folds the subtasks drawn under this row. */
  fold?: { open: boolean; onToggle: () => void };
  properties: readonly PropertyId[];
  cols: string;
  colsStyle: CSSProperties;
  now: Date;
  projects: DbProject[];
  projectById: Map<number, DbProject>;
  tags: DbTaskTag[];
  tagById: Map<number, DbTaskTag>;
  actions: CellActions;
  /** The selection's slot; `onToggle` and `onRange` are absent on a row that cannot be selected. */
  select?: { selected: boolean; onToggle?: () => void; onRange?: () => void };
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const project = projectOf(task, projectById);
  // Without `onPicker` no list drives the pickers (the Projects list), so
  // each opens from its own trigger.
  const placement = (kind: PickerKind) =>
    onPicker
      ? {
          open: picker?.kind === kind,
          onOpenChange: (open: boolean) => onPicker(open ? kind : null),
          anchor: picker?.kind === kind && picker.onRow ? rowRef : undefined,
        }
      : {};
  const done = task.done_at != null;
  const ring = progress && progress.total > 0 && (
    fold ? (
      <button
        type="button"
        aria-label={`${progress.done} of ${progress.total} subtasks complete; ${fold.open ? "collapse" : "expand"} subtasks`}
        aria-expanded={fold.open}
        onClick={fold.onToggle}
        className="relative z-[1] shrink-0 cursor-pointer rounded-full outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <SubtaskProgressIndicator progress={progress} />
      </button>
    ) : (
      <span className={cn("shrink-0", context && "opacity-50")}>
        <SubtaskProgressIndicator progress={progress} />
      </span>
    )
  );

  const selected = select?.selected ?? false;
  // Capture, so the title's link and the cells' pickers never see a ⇧-click or ⌘-click.
  const selectClick = (e: MouseEvent) => {
    if (!select || (e.button != null && e.button !== 0)) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      select.onRange?.();
      onFocusRow?.();
      return;
    }
    if (mod && select.onToggle) {
      e.preventDefault();
      e.stopPropagation();
      select.onToggle();
      onFocusRow?.();
    }
  };

  return (
    <div
      ref={rowRef}
      data-list-key={listKey}
      onClick={onFocusRow}
      onClickCapture={selectClick}
      // Keeps a ⇧-click from extending a text selection.
      onMouseDown={select ? (e) => e.shiftKey && e.preventDefault() : undefined}
      style={colsStyle}
      className={cn(
        cols,
        "group/row relative h-[38px] transition-colors",
        // An indigo chip's tint is the selected tint in the light theme: a ring keeps its edge.
        selected ? "bg-brand/13 [&_[data-tag-chip]]:ring-1 [&_[data-tag-chip]]:ring-current/25 [&_[data-tag-chip]]:ring-inset" : focused ? "bg-surface" : "hover:bg-surface/60",
        focused && "shadow-[inset_2px_0_0_var(--color-brand)]",
      )}
    >
      {select && (
        <span className="relative h-full">
          {select.onToggle && (
            <button
              type="button"
              role="checkbox"
              aria-checked={selected}
              aria-label={`Select ${task.title}`}
              onClick={(e) => {
                e.stopPropagation();
                select.onToggle?.();
                onFocusRow?.();
              }}
              className={cn(
                // Spans the full row height from the left edge right up to the status glyph
                // (covering the tree connector on subtasks too) so clicking anywhere on the
                // left side selects instead of hitting the row link.
                "group/check absolute inset-y-0 -left-2 z-[1] flex cursor-pointer items-center pl-2 outline-none focus-visible:opacity-100",
                tree ? "-right-[41px]" : "-right-3",
                selected || focused ? "opacity-100" : "opacity-0 group-hover/row:opacity-100",
              )}
            >
              <span className={cn(
                "flex size-[18px] items-center justify-center rounded group-focus-visible/check:ring-[3px] group-focus-visible/check:ring-ring/50",
                context && "opacity-70",
              )}>
                {selected
                  ? <CheckSquare size={16} weight="fill" className="text-brand" />
                  : <Square size={16} className="text-muted-foreground transition-colors group-hover/check:text-foreground" />}
              </span>
            </button>
          )}
        </span>
      )}
      <div style={indent ? { paddingLeft: indent } : undefined} className="flex h-full min-w-0 items-center gap-2">
        {tree && <TreeLine last={tree === "last"} />}
        {context ? (
          <span className="flex size-5 shrink-0 items-center justify-center opacity-45">
            <TaskGlyph variant={taskVariant(project, task.column_id)} size={15} />
          </span>
        ) : (
          <StatusPill
            {...placement("status")}
            project={project}
            columnId={task.column_id}
            onPick={(id) => actions.onMove(task, id)}
            glyphOnly
            className="relative z-[1]"
          />
        )}
        <Link
          to={taskHref(task.project_id, task)}
          data-tab-skip={select?.onToggle ? "" : undefined}
          className={cn(
            "min-w-0 truncate text-[13px] outline-none after:absolute after:inset-0 focus-visible:underline",
            context && "opacity-45",
            done ? "text-muted-foreground line-through" : "text-foreground",
          )}
        >
          {task.title}
        </Link>
        <AgentMark source={task.source} className={context ? "opacity-45" : undefined} />
        {ring}
        {!context && <PendingMark task={task} project={project} tagById={tagById} now={now} />}
      </div>

      {properties.map((id) => {
        const wide = COLUMNS[id].wide ? "task-col-wide" : undefined;
        if (context) return <span key={id} className={wide} />;
        switch (id) {
          case "tags":
            return (
              <div key={id} data-cell="tags" className={cn("flex min-w-0", wide)}>
                <TagsCell task={task} tags={tags} tagById={tagById} onTags={actions.onTags} onCreateTag={actions.onCreateTag} placement={placement("tags")} />
              </div>
            );
          case "project":
            return (
              <div key={id} data-cell="project" className={cn("flex min-w-0", wide)}>
                <ProjectCell task={task} projects={projects} onRefile={actions.onRefile} placement={placement("project")} />
              </div>
            );
          case "subject":
            return <div key={id} className={wide}><SubjectCell task={task} /></div>;
          case "due":
            return (
              <div key={id} data-cell="due" className={cn("flex min-w-0", wide)}>
                <DueCell task={task} now={now} onDue={actions.onDue} placement={placement("due")} />
              </div>
            );
          case "updated":
            return <StampCell key={id} value={task.updated_at} now={now} className={wide} />;
          case "created":
            return <StampCell key={id} value={task.created_at} now={now} className={wide} />;
        }
      })}

      {/* A key's picker for a column Display hides, placed by the row. */}
      {picker?.kind === "tags" && !properties.includes("tags") && (
        <TagPicker {...placement("tags")} tags={tags} value={task.tag_ids} onChange={(ids) => actions.onTags(task, ids)} onCreate={actions.onCreateTag} />
      )}
      {picker?.kind === "project" && !properties.includes("project") && (
        <ProjectPicker {...placement("project")} projects={projects} value={task.project_id} onPick={(id) => actions.onRefile(task, id)} />
      )}
      {picker?.kind === "due" && !properties.includes("due") && (
        <DatePicker {...placement("due")} kind="due" value={task.due_at} other={task.starts_at} onCommit={(dueAt) => actions.onDue(task, dueAt)} />
      )}
    </div>
  );
}
