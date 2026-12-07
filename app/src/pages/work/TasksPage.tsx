import { useTaskFilterState } from "@/components/projects/tasks/useTaskFilterState";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { TasksView } from "@/components/projects/tasks/TasksView";
import { DisplayMenu } from "@/components/projects/display/DisplayMenu";
import { DISPLAY_KEY, readDisplay, writeDisplay } from "@/components/projects/display/settings";
import { NewTaskButton } from "@/components/projects/nav/NewTaskButton";
import { useCreateTask } from "@/components/projects/nav/useCreateTask";
import { SectionHeader } from "@/components/projects/page/SectionHeader";
import {
  filteredColumns,
  isFiltered,
  matchesFilter,
} from "@/components/projects/tasks/filterRules";
import { taskFilterCounts } from "@/components/projects/tasks/filterCounts";
import { TaskFilterChips, TaskFilterMenu, type FilterScope } from "@/components/projects/tasks/TaskFilters";
import { TaskToolbar } from "@/components/projects/tasks/TaskToolbar";
import { UNIVERSAL_COLUMNS } from "@/components/projects/tasks/universalTasks";
import { useToolbarMenus } from "@/components/projects/tasks/useToolbarMenus";
import { sortTasks } from "@/components/projects/tasks/taskSort";
import {
  matchesSearch,
  parseSubjectParam,
  parseTagParam,
} from "@/components/projects/tasks/taskViews";
import { useDockPage } from "@/components/projects/dock/useDockPage";
import type { DockPage } from "@/lib/planning/dockContext";
import { useTaskActions } from "@/components/projects/tasks/useTaskActions";
import { useTaskList } from "@/hooks/data/useTaskList";
import { useTaskTags } from "@/hooks/data/useTaskTags";
import { useSubjects } from "@/hooks/data/useSubjects";
import { displayName } from "@/lib/format/format";
import { useStoredState } from "@/hooks/ui/useStoredState";
import { useTasksPanel } from "@/layouts/TasksLayout";
import { type DbTaskTag } from "@/lib/planning/projects";

/**
 * Every task across every project, plus unfiled ones.
 *
 * What is listed is the nav column's tag (`?tag=`), the
 * search, and Filter (its chips under the toolbar), ANDed; how it is drawn is
 * the Display menu (`app/src/components/projects/display/`). Spanning projects costs manual
 * order: `position` is only comparable inside one project's column, so lists
 * are sorted and a board drag within a column is a no-op
 * (`app/src/components/projects/tasks/universalTasks.ts`).
 */
export default function TasksPage() {
  const [params] = useSearchParams();
  const tagParam = parseTagParam(params.get("tag"));

  const [display, setDisplay] = useStoredState(DISPLAY_KEY, readDisplay, writeDisplay);
  const [pickedFilter, setFilter] = useTaskFilterState();
  const [query, setQuery] = useState("");
  const panel = useTasksPanel();
  const menus = useToolbarMenus();

  // Not `projectsStore`, which holds one open project. One read of everything;
  // the tag, search and filter are predicates over it. Refreshes on
  // `PROJECTS_UPDATED_EVENT`.
  const { tasks, projects, projectById, loaded } = useTaskList("all");
  const { tags, byId: tagById, loaded: tagsLoaded } = useTaskTags();
  // A tag deleted from elsewhere leaves a stale link; it selects nothing.
  const tagId = tagParam != null && (!tagsLoaded || tagById.has(tagParam)) ? tagParam : null;
  const tag: DbTaskTag | undefined = tagId != null ? tagById.get(tagId) : undefined;
  // Likewise a deleted tag still ticked in the filter popover.
  const filter = useMemo(
    () =>
      !tagsLoaded || pickedFilter.tags.every((id) => tagById.has(id))
        ? pickedFilter
        : { ...pickedFilter, tags: pickedFilter.tags.filter((id) => tagById.has(id)) },
    [pickedFilter, tagById, tagsLoaded],
  );

  const actions = useTaskActions(tasks);
  const create = useCreateTask();
  const { subjects } = useSubjects();
  const bandSubjects = useMemo(
    () => subjects.map((s) => ({ id: s.id, code: s.code, name: displayName(s.name, s.code), current: Boolean(s.is_current) })),
    [subjects],
  );

  // Search, nav and completion apply to rows and option counts alike. Each
  // filter menu counts its alternatives before its own selection is applied.
  const candidates = useMemo(() => {
    const tagName = (id: number) => tagById.get(id)?.name;
    return tasks.filter((t) =>
      (display.showCompleted || t.done_at == null) &&
      (tagId == null || t.tag_ids.includes(tagId)) &&
      matchesSearch(t, query, tagName),
    );
  }, [tasks, display.showCompleted, tagId, query, tagById]);

  const { shown, counts } = useMemo(() => {
    const now = Date.now();
    return {
      shown: sortTasks(candidates.filter((t) => matchesFilter(t, filter, projectById, now)), display.sort, projectById),
      counts: taskFilterCounts(candidates, filter, projectById, now),
    };
  }, [candidates, filter, display.sort, projectById]);

  const columns = useMemo(() => filteredColumns(filter), [filter]);
  const scope = useMemo<FilterScope>(() => ({
    fields: ["status", "tags", "project", "subject", "due", "archived"],
    columns: UNIVERSAL_COLUMNS, tags, projects, subjects, counts,
  }), [tags, projects, subjects, counts]);

  const subjectParam = parseSubjectParam(params.get("subject"));
  const subjectId = typeof subjectParam === "number" && subjects.some((s) => s.id === subjectParam) ? subjectParam : null;
  const dockPage = useMemo<DockPage>(() => ({
    kind: "tasks",
    tag: tag ? { id: tag.id, name: tag.name } : null,
    subjectScope: filter.subject === "any" ? null : filter.subject,
    subjectId,
    filters: { filter, fields: scope.fields, columns: UNIVERSAL_COLUMNS, tags, projects },
    query,
  }), [tag, filter, subjectId, scope.fields, tags, projects, query]);
  useDockPage(dockPage);

  const title = tag ? tag.name : "All tasks";
  const empty =
    tasks.length === 0
      ? "No tasks yet — add one with New task, or break a project down on its board."
      : isFiltered(filter) || query.trim() || tagId != null || !display.showCompleted
        ? "Nothing matches — change the tag, the search or the filters."
        : "Nothing to show.";

  return (
    <div className="flex h-full flex-col">
      <SectionHeader title={title} meta={`${shown.length} ${shown.length === 1 ? "task" : "tasks"}`} />

      <TaskToolbar
        value={query}
        onChange={setQuery}
        // The nav column holds New task; folded away, it moves here.
        end={panel?.collapsed && <NewTaskButton projects={projects} onCreate={create} />}
        chips={<TaskFilterChips filter={filter} onChange={setFilter} scope={scope} />}
      >
        <TaskFilterMenu filter={filter} onChange={setFilter} scope={scope} shortcut={display.view === "table" ? "F" : undefined} {...menus.filter} />
        <DisplayMenu display={display} onChange={setDisplay} shortcut={display.view === "table" ? "⇧V" : undefined} {...menus.display} />
      </TaskToolbar>

      <div className="min-h-0 flex-1">
        {!loaded ? (
          <div className="flex h-full items-center justify-center px-6">
            <p className="text-xs text-muted-foreground">Loading…</p>
          </div>
        ) : (
          <TasksView
            columns={columns}
            tasks={shown}
            allTasks={tasks}
            projects={projects}
            projectById={projectById}
            tags={tags}
            tagById={tagById}
            subjects={bandSubjects}
            display={display}
            onSort={(sort) => setDisplay((d) => ({ ...d, sort }))}
            empty={empty}
            actions={actions}
            onAdd={({ title, projectId = null, ...preset }) => create(projectId, title, preset)}
            bandsKey="oculus-tasks-bands"
            onMenu={menus.open}
          />
        )}
      </div>
    </div>
  );
}
