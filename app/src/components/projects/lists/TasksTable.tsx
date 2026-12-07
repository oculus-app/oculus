import { useMemo, useState, type ReactNode } from "react";
import { Fold } from "@/components/ui/Fold";
import { GridTable } from "@/components/ui/table/GridTable";
import { TableGroup } from "@/components/ui/table/TableGroup";
import { useStoredSet } from "@/hooks/ui/useStoredState";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import type { TasksDisplay } from "../display/settings";
import { InlineAdd } from "../fields/InlineAdd";
import { listEntries, subtaskProgress, taskTree, type ListEntry } from "../tasks/taskTree";
import { groupTasks, type GroupSubject, type NewTaskInput, type TaskGroup } from "../tasks/taskGroups";
import type { TaskSort } from "../tasks/taskSort";
import type { CellActions } from "./TaskCells";
import { TaskGroupMark } from "./TaskGroupMark";
import { TaskRow } from "./TaskRow";
import { TaskTableHeaders } from "./TaskTableHeaders";
import { columnIds, gridStyle } from "./tasksColumns";

/**
 * The Tasks table: one `GridTable` whose columns follow the Display settings
 * (Name, then the shown properties), in sticky bands by Display's grouping.
 * Rows arrive filtered and sorted. Nested, a subtask sits under its parent
 * in its own group, the parent repeated faded where it is not in that group
 * (`listEntries`). Not drag-reorderable: `position` only compares within one
 * project's column (`../tasks/universalTasks.ts`).
 */

const COLS = "task-grid grid items-center gap-3 px-5";

export function TasksTable({
  tasks,
  allTasks = tasks,
  projects,
  projectById,
  tags,
  tagById,
  display,
  onSort,
  empty,
  actions,
  footer,
  project,
  subjects,
  onAdd,
  bandsKey,
}: {
  tasks: DbTaskWithProject[];
  footer?: ReactNode;
  /** A project's Tasks tab: its board's columns are the status bands. */
  project?: DbProject;
  /** Unfiltered tasks: progress counts hidden subtasks, and a context row
   *  can name a parent the filters hide. */
  allTasks?: DbTaskWithProject[];
  /** Archived included; `projectById` is the same list keyed by id. */
  projects: DbProject[];
  projectById: Map<number, DbProject>;
  tags: DbTaskTag[];
  tagById: Map<number, DbTaskTag>;
  /** Subject bands' names and order. */
  subjects?: readonly GroupSubject[];
  display: TasksDisplay;
  /** A click on a sortable header. */
  onSort: (sort: TaskSort) => void;
  empty: string | false;
  actions: CellActions;
  /** A band's `+`: a task with that band's value. */
  onAdd?: (input: NewTaskInput) => void;
  /** Where the bands folded against their default are kept. */
  bandsKey: string;
}) {
  const columns = useMemo(() => columnIds(display.properties), [display.properties]);
  const colsStyle = useMemo(() => gridStyle(columns), [columns]);
  // One clock per pass, so "Today" and "overdue" agree across rows.
  const now = useMemo(() => new Date(), [tasks]);
  const allById = useMemo(() => new Map(allTasks.map((t) => [t.id, t])), [allTasks]);
  const progressById = useMemo(() => new Map(taskTree(allTasks).map((node) => [node.task.id, subtaskProgress(node)])), [allTasks]);
  const nested = display.subtasks === "nested";

  const groups = useMemo(
    () => groupTasks(tasks, display.group, {
      projectById, tags, subjects, now: now.getTime(), columns: project?.columns,
      showEmpty: display.showEmptyGroups, emptyProjects: project ? [project] : undefined,
    }),
    [tasks, display.group, display.showEmptyGroups, projectById, tags, subjects, now, project],
  );

  // Bands whose fold differs from their default; Done starts folded.
  const [flipped, setFlipped] = useStoredSet(bandsKey);
  const bandKey = (group: TaskGroup) => `${display.group}:${group.key}`;
  const foldedByDefault = (group: TaskGroup) => group.mark.kind === "status" && group.mark.variant === "done";
  const bandOpen = (group: TaskGroup) => foldedByDefault(group) === flipped.has(bandKey(group));
  const flip = (group: TaskGroup) => setFlipped((prev) => {
    const next = new Set(prev);
    if (!next.delete(bandKey(group))) next.add(bandKey(group));
    return next;
  });

  const [foldedParents, setFoldedParents] = useState<ReadonlySet<number>>(new Set());
  const [adding, setAdding] = useState<string | null>(null);

  const row = (task: DbTaskWithProject, extra: Partial<Parameters<typeof TaskRow>[0]> = {}) => (
    <TaskRow
      key={`${extra.context ? "c" : "t"}${task.id}`}
      task={task}
      progress={progressById.get(task.id)}
      properties={display.properties}
      cols={COLS}
      colsStyle={colsStyle}
      now={now}
      projects={projects}
      projectById={projectById}
      tags={tags}
      tagById={tagById}
      actions={actions}
      {...extra}
    />
  );

  const entryRows = (entry: ListEntry<DbTaskWithProject>) => {
    const { task, context, children } = entry;
    if (children.length === 0) return [row(task, { context })];
    const open = context || !foldedParents.has(task.id);
    const onToggle = () => setFoldedParents((prev) => {
      const next = new Set(prev);
      if (!next.delete(task.id)) next.add(task.id);
      return next;
    });
    return [
      row(task, { context, fold: context ? undefined : { open, onToggle } }),
      <Fold key={`kids:${context ? "c" : "t"}${task.id}`} open={open} className="divide-y divide-border-subtle">
        {children.map((child, i) => row(child, { tree: i === children.length - 1 ? "last" : "mid" }))}
      </Fold>,
    ];
  };

  const addRow = (group: TaskGroup) => (
    <div key="adding" style={colsStyle} className={`${COLS} h-[38px]`}>
      {/* The field's text starts where titles do: past the glyph and gap, less its own padding. */}
      <div className="flex min-w-0 pl-[18px]">
        <InlineAdd
          label={`New task in ${group.label}`}
          placeholder="Task title"
          defaultEditing
          onAdd={(title) => onAdd?.({ ...group.preset, title })}
          onClose={() => setAdding(null)}
          inputClassName="h-7 py-0 text-[13px]"
        />
      </div>
    </div>
  );

  return (
    <div className="task-table">
      <GridTable
        cols={COLS}
        colsStyle={colsStyle}
        stickyGroups={display.group !== "none"}
        header={<TaskTableHeaders columns={columns} sort={display.sort} onSort={onSort} />}
        empty={groups.length === 0 && empty}
      >
        {display.group === "none" ? (
          <div className="divide-y divide-border-subtle border-b border-border-subtle">
            {groups.flatMap((g) => listEntries(g.tasks, allById, nested).flatMap(entryRows))}
          </div>
        ) : (
          groups.map((group) => (
            <TableGroup
              key={group.key}
              label={group.label}
              count={group.tasks.length}
              icon={<TaskGroupMark mark={group.mark} />}
              open={bandOpen(group) || adding === group.key}
              onToggle={() => {
                if (adding === group.key) setAdding(null);
                flip(group);
              }}
              onAdd={onAdd && group.preset ? () => setAdding(group.key) : undefined}
              addLabel={`New task in ${group.label}`}
            >
              {adding === group.key && addRow(group)}
              {listEntries(group.tasks, allById, nested).flatMap(entryRows)}
            </TableGroup>
          ))
        )}
        {footer}
      </GridTable>
    </div>
  );
}
