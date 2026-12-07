import { useMemo, useState } from "react";
import type { DbProject, DbTaskWithProject } from "@/lib/planning/projects";
import { useTaskTags } from "@/hooks/data/useTaskTags";
import { useStoredState } from "@/hooks/ui/useStoredState";
import { DisplayMenu } from "../display/DisplayMenu";
import { PROJECT_DISPLAY, PROJECT_DISPLAY_KEY, readDisplay, writeDisplay, type TasksDisplay } from "../display/settings";
import { taskFilterCounts } from "../tasks/filterCounts";
import { DEFAULT_FILTER, filteredColumns, matchesFilter } from "../tasks/filterRules";
import { boardColumns, taskTree } from "../tasks/taskTree";
import type { NewTaskInput } from "../tasks/taskGroups";
import { matchesSearch } from "../tasks/taskViews";
import { sortTasks } from "../tasks/taskSort";
import { TaskFilterChips, TaskFilterMenu, type FilterScope } from "../tasks/TaskFilters";
import { TaskToolbar } from "../tasks/TaskToolbar";
import { useToolbarMenus } from "../tasks/useToolbarMenus";
import { TasksView } from "../tasks/TasksView";
import { useTaskActions } from "../tasks/useTaskActions";
import { useDockPage } from "../dock/useDockPage";
import type { DockPage } from "@/lib/planning/dockContext";
import { ProjectTimeline, type TimelineZoom } from "../timeline/ProjectTimeline";

/** A project supplies the scope and statuses to the shared task views. */
export function ProjectTasks({ project, tasks, projects, projectById, view, onView, zoom, onCreate }: {
  project: DbProject;
  tasks: DbTaskWithProject[];
  projects: DbProject[];
  projectById: Map<number, DbProject>;
  view: "board" | "table" | "timeline";
  onView: (view: "board" | "table" | "timeline") => void;
  zoom: TimelineZoom;
  onCreate: (input: NewTaskInput) => void;
}) {
  const [stored, setStored] = useStoredState(PROJECT_DISPLAY_KEY, (raw) => readDisplay(raw, PROJECT_DISPLAY), writeDisplay);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(DEFAULT_FILTER);
  const { tags, byId: tagById } = useTaskTags();
  const actions = useTaskActions(tasks);
  const display = useMemo(() => ({ ...stored, view: view === "timeline" ? stored.view : view }), [stored, view]);
  const defaults = useMemo(() => ({ ...PROJECT_DISPLAY, view: display.view }), [display.view]);
  const onDisplay = (next: TasksDisplay) => { setStored(next); onView(next.view); };
  const ownColumns = useMemo(() => boardColumns(project), [project]);
  const columns = useMemo(() => filteredColumns(filter, ownColumns), [filter, ownColumns]);
  const menus = useToolbarMenus();
  const { shown, counts } = useMemo(() => {
    const now = Date.now();
    const candidates = tasks.filter((task) =>
      (display.showCompleted || task.done_at == null) && matchesSearch(task, query, (id) => tagById.get(id)?.name));
    return {
      shown: sortTasks(candidates.filter((task) => matchesFilter(task, filter, projectById, now, project)), display.sort, projectById, ownColumns),
      counts: taskFilterCounts(candidates, filter, projectById, now, project),
    };
  }, [tasks, display.showCompleted, display.sort, query, tagById, filter, projectById, project, ownColumns]);
  // Scoped to the project: no Project or Subject field, and its archive is the page's own.
  const scope = useMemo<FilterScope>(() => ({ fields: ["status", "tags", "due"], columns: ownColumns, tags, counts }), [ownColumns, tags, counts]);
  const dockPage = useMemo<DockPage>(() => ({
    kind: "project",
    project: { id: project.id, name: project.name, subjectCode: project.subject_code, subjectId: project.subject_id },
    tab: "tasks",
    filters: { filter, fields: scope.fields, columns: ownColumns, tags },
    query,
  }), [project.id, project.name, project.subject_code, project.subject_id, filter, scope.fields, ownColumns, tags, query]);
  useDockPage(dockPage);
  const nodes = useMemo(() => taskTree(shown), [shown]);
  return <div className="flex h-full min-h-0 flex-col">
    <TaskToolbar value={query} onChange={setQuery} chips={<TaskFilterChips filter={filter} onChange={setFilter} scope={scope} />}>
      <TaskFilterMenu filter={filter} onChange={setFilter} scope={scope} shortcut={view === "table" ? "F" : undefined} {...menus.filter} />
      {view !== "timeline" && <DisplayMenu display={display} onChange={onDisplay} defaults={defaults} showLayout={false} shortcut={view === "table" ? "⇧V" : undefined} {...menus.display} />}
    </TaskToolbar>
    <div className="min-h-0 flex-1">
      {view === "timeline" ? <ProjectTimeline project={project} nodes={nodes} zoom={zoom} /> : (
        <TasksView tasks={shown} allTasks={tasks} projects={projects} projectById={projectById}
          tags={tags} tagById={tagById} display={display} onSort={(sort) => onDisplay({ ...display, sort })}
          columns={columns} project={project} onCreate={onCreate} actions={actions} bandsKey="oculus-project-tasks-bands" onMenu={menus.open}
          empty={tasks.length === 0 ? "No tasks yet — add the first task below." : "No tasks match — change the search, filters or Display options."} />
      )}
    </div>
  </div>;
}
