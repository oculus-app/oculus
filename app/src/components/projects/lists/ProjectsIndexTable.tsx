import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Fold } from "@/components/ui/Fold";
import { GridTable } from "@/components/ui/table/GridTable";
import { useStoredState } from "@/hooks/ui/useStoredState";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import { subtaskProgress, taskTree } from "../tasks/taskTree";
import type { TaskSort } from "../tasks/taskSort";
import type { CellActions } from "./TaskCells";
import { TaskRow } from "./TaskRow";
import { ProjectIndexRow } from "./ProjectIndexRow";
import { ProjectGroupBand } from "./ProjectGroupBand";
import { ProjectTableHeaders } from "./ProjectTableHeaders";
import { PROJECT_COLS, PROJECT_COLS_STYLE, PROJECT_TABLE_MIN_WIDTH, TASK_COLS_STYLE, TASK_PROPERTIES } from "./projectColumns";
import { ARCHIVED_KEY, groupProjects, type GroupSubject, type ProjectGroupBy } from "./projectGroups";
import type { ProjectRowActions } from "./useProjectActions";
import type { ProjectBranch } from "./projectTableData";

const EMPTY_KEYS: ReadonlySet<string> = new Set();

/** One scrolling table of project → task → subtask, in bands by `group`, the
 *  task rows being the Tasks page's. Archived is the last band, folded until opened. */
export function ProjectsIndexTable({ branches, tasks, projects, projectById, tags, tagById, expanded, onToggle,
  query, sort, onSort, group, subjects, actions, taskActions, empty }: {
  branches: ProjectBranch[];
  tasks: DbTaskWithProject[];
  projects: DbProject[];
  projectById: Map<number, DbProject>;
  tags: DbTaskTag[];
  tagById: Map<number, DbTaskTag>;
  expanded: ReadonlySet<string>;
  onToggle: (id: number) => void;
  query: string;
  /** Shown instead of the rows while there are none. */
  empty?: ReactNode;
  sort: TaskSort;
  onSort: (sort: TaskSort) => void;
  group: ProjectGroupBy;
  /** In band order. */
  subjects: readonly GroupSubject[];
  actions: ProjectRowActions;
  taskActions: CellActions;
}) {
  const searching = Boolean(query.trim());
  const [searchState, setSearchState] = useState({ query: "", keys: EMPTY_KEYS });
  const searchClosed = searchState.query === query ? searchState.keys : EMPTY_KEYS;
  const toggleSearch = (key: string) => setSearchState(prev => {
    const keys = new Set(prev.query === query ? prev.keys : []);
    if (!keys.delete(key)) keys.add(key);
    return { query, keys };
  });
  const [archivedOpen, setArchivedOpen] = useStoredState("oculus-projects-archived-open", v => v === "true");
  // Local and unsaved, keyed by grouping: bands open again on the next visit.
  const [foldedBands, setFoldedBands] = useState<ReadonlySet<string>>(new Set());
  const [foldedTasks, setFoldedTasks] = useState<ReadonlySet<number>>(new Set());
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const progressById = useMemo(() => new Map(taskTree(tasks).map(n => [n.task.id, subtaskProgress(n)])), [tasks]);
  const now = useMemo(() => new Date(), [tasks, projects]);
  const groups = useMemo(() => groupProjects(branches, group, subjects, now), [branches, group, subjects, now]);
  const flip = <T,>(set: ReadonlySet<T>, item: T) => {
    const next = new Set(set);
    if (!next.delete(item)) next.add(item);
    return next;
  };
  const toggleTask = (id: number) => searching ? toggleSearch(`task:${id}`) : setFoldedTasks(prev => flip(prev, id));
  const bandOpen = (key: string) => key === ARCHIVED_KEY
    ? (searching ? !searchClosed.has(key) : archivedOpen) : !foldedBands.has(`${group}:${key}`);
  const toggleBand = (key: string) => key === ARCHIVED_KEY
    ? (searching ? toggleSearch(key) : setArchivedOpen(v => !v)) : setFoldedBands(prev => flip(prev, `${group}:${key}`));
  const taskRow = (id: number, childrenCount: number, depth: number) => {
    const task = byId.get(id);
    if (!task) return null;
    return <TaskRow key={id} task={task} parent={task.parent_id != null ? byId.get(task.parent_id) ?? null : null}
      depth={depth} reserveToggle childrenCount={childrenCount} childrenProgress={progressById.get(id)}
      childrenOpen={searching ? !searchClosed.has(`task:${id}`) : !foldedTasks.has(id)} onToggleChildren={() => toggleTask(id)} properties={TASK_PROPERTIES}
      cols={PROJECT_COLS} colsStyle={TASK_COLS_STYLE} now={now} projects={projects} projectById={projectById}
      tags={tags} tagById={tagById} actions={taskActions} />;
  };
  const rows = (list: ProjectBranch[]) => list.map(branch => {
    const id = branch.project.id;
    const open = searching ? !searchClosed.has(`project:${id}`) : expanded.has(String(id));
    return <Fragment key={id}>
      <ProjectIndexRow branch={branch} open={open} onToggle={() => searching ? toggleSearch(`project:${id}`) : onToggle(id)}
        now={now} actions={actions} tags={tags} showSubject={group !== "subject"} />
      <Fold open={open} className="divide-y divide-border-subtle">
        {branch.nodes.flatMap(node => [taskRow(node.task.id, node.children.length, 1),
          node.children.length > 0 && <Fold key={`kids:${node.task.id}`} open={searching ? !searchClosed.has(`task:${node.task.id}`) : !foldedTasks.has(node.task.id)} className="divide-y divide-border-subtle">
            {node.children.map(child => taskRow(child.id, 0, 2))}
          </Fold>])}
      </Fold>
    </Fragment>;
  });
  return <GridTable cols={PROJECT_COLS} colsStyle={PROJECT_COLS_STYLE} minWidth={PROJECT_TABLE_MIN_WIDTH} stickyGroups
    header={<ProjectTableHeaders sort={sort} onSort={onSort} />}
    empty={branches.length === 0 && (empty ?? (searching ? "No projects or tasks match your search." : "No projects yet."))}>
    {groups.map(g => g.band
      ? <ProjectGroupBand key={g.key} label={g.label} mark={g.mark} count={g.branches.length}
          open={bandOpen(g.key)} onToggle={() => toggleBand(g.key)}>{rows(g.branches)}</ProjectGroupBand>
      : <div key={g.key} className="divide-y divide-border-subtle border-b border-border-subtle">{rows(g.branches)}</div>)}
  </GridTable>;
}
