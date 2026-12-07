import { useCallback, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useDockPage } from "@/components/projects/dock/useDockPage";
import { parseSubjectParam } from "@/components/projects/tasks/taskViews";
import type { DockPage } from "@/lib/planning/dockContext";
import { NewProjectButton } from "@/components/projects/nav/NewProjectButton";
import { SectionHeader } from "@/components/projects/page/SectionHeader";
import { ProjectsIndexTable } from "@/components/projects/lists/ProjectsIndexTable";
import { TaskFilterChips, TaskFilterMenu, type FilterScope } from "@/components/projects/tasks/TaskFilters";
import { UNIVERSAL_COLUMNS } from "@/components/projects/tasks/universalTasks";
import { useTaskFilterState } from "@/components/projects/tasks/useTaskFilterState";
import { isFiltered } from "@/components/projects/tasks/filterRules";
import { matchesProjectFilter, projectSubjectCounts } from "@/components/projects/lists/projectFilters";
import { projectTableData } from "@/components/projects/lists/projectTableData";
import { projectHref } from "@/components/projects/nav/projectHref";
import { useProjectActions } from "@/components/projects/lists/useProjectActions";
import { TaskToolbar } from "@/components/projects/tasks/TaskToolbar";
import { useTaskActions } from "@/components/projects/tasks/useTaskActions";
import { ProjectsDisplayMenu } from "@/components/projects/lists/ProjectsDisplayMenu";
import { PROJECTS_DISPLAY_KEY, readProjectsDisplay, writeProjectsDisplay } from "@/components/projects/lists/projectsDisplay";
import type { TaskSort } from "@/components/projects/tasks/taskSort";
import { displayName } from "@/lib/format/format";
import { useSubjects } from "@/hooks/data/useSubjects";
import { useTaskList } from "@/hooks/data/useTaskList";
import { useTaskTags } from "@/hooks/data/useTaskTags";
import { useStoredSet, useStoredState } from "@/hooks/ui/useStoredState";
import { useProjectsStore } from "@/stores/planning/projectsStore";

/** Projects and their expandable task trees share one full-width table. */
export default function ProjectsIndexPage() {
  const { subjects } = useSubjects();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { tasks, projects, projectById, loaded } = useTaskList("all");
  const { tags, byId: tagById, loaded: tagsLoaded } = useTaskTags();
  const createProject = useProjectsStore(s => s.createProject);
  const [pickedFilter, setFilter] = useTaskFilterState();
  const filter = useMemo(() => tagsLoaded
    ? { ...pickedFilter, tags: pickedFilter.tags.filter(id => tagById.has(id)) } : pickedFilter,
    [pickedFilter, tagsLoaded, tagById]);
  const [query, setQuery] = useState("");
  const [display, setDisplay] = useStoredState(PROJECTS_DISPLAY_KEY, readProjectsDisplay, writeProjectsDisplay);
  const { sort } = display;
  const setSort = useCallback((next: TaskSort) => setDisplay(d => ({ ...d, sort: next })), [setDisplay]);
  const bandSubjects = useMemo(() => subjects.map(s => ({ id: s.id, code: s.code, name: displayName(s.name, s.code) })), [subjects]);
  const [expanded, setExpanded] = useStoredSet("oculus-projects-expanded");
  const searched = useMemo(() => projectTableData(projects, tasks, query, sort, id => tagById.get(id)?.name), [projects, tasks, query, sort, tagById]);
  const { branches, counts } = useMemo(() => {
    const now = Date.now();
    // Status uses the full tree even when search keeps only a matching subtask.
    const full = new Map(projectTableData(projects, tasks, "", sort, id => tagById.get(id)?.name)
      .map(branch => [branch.project.id, branch]));
    const candidates = searched.map(branch => full.get(branch.project.id)!);
    const matching = new Set(candidates.filter(b => matchesProjectFilter(b, filter, tagById, projectById, now)).map(b => b.project.id));
    return { branches: searched.filter(b => matching.has(b.project.id)),
      counts: projectSubjectCounts(candidates, filter, tagById, projectById, now) };
  }, [searched, projects, tasks, sort, filter, tagById, projectById]);
  const scope = useMemo<FilterScope>(() => ({
    fields: ["status", "tags", "subject", "due", "archived"], columns: UNIVERSAL_COLUMNS, tags, subjects, counts,
    note: "Status matches a project's tasks; tags and due match the project.",
  }), [tags, subjects, counts]);
  const subjectParam = parseSubjectParam(params.get("subject"));
  const subjectId = typeof subjectParam === "number" && subjects.some(s => s.id === subjectParam) ? subjectParam : null;
  const dockPage = useMemo<DockPage>(() => ({
    kind: "projects",
    subjectScope: filter.subject === "any" ? null : filter.subject,
    subjectId,
    filters: { filter, fields: scope.fields, columns: UNIVERSAL_COLUMNS, tags, projects },
    query,
  }), [filter, subjectId, scope.fields, tags, projects, query]);
  useDockPage(dockPage);
  const actions = useProjectActions();
  const taskActions = useTaskActions(tasks);
  const toggle = (id: number) => setExpanded(prev => {
    const next = new Set(prev);
    if (!next.delete(String(id))) next.add(String(id));
    return next;
  });
  const allExpanded = branches.length > 0 && branches.every(b => expanded.has(String(b.project.id)));
  const create = useCallback((subjectId: number | null, name: string) => {
    createProject({ name, subjectId }).then(id => navigate(projectHref({id, name})))
      .catch(e => console.error("create project failed", e));
  }, [createProject, navigate]);
  const newProject = <NewProjectButton subjects={subjects} onCreate={create} />;
  const empty = query.trim() ? undefined
    : isFiltered(filter) ? "No projects match — change the search or filters."
    : projects.length === 0 ? <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <p className="text-xs text-muted-foreground">A project gathers the tasks for one assignment, exam or goal, with its own board and due date.</p>
      {newProject}
    </div> : undefined;
  return <div className="flex h-full min-h-0 flex-col">
    <SectionHeader title="Projects" meta={`${branches.length} ${branches.length === 1 ? "project" : "projects"}`} />
    <TaskToolbar value={query} onChange={setQuery} placeholder="Search projects and tasks"
      end={newProject} chips={<TaskFilterChips filter={filter} onChange={setFilter} scope={scope} />}>
      <Button variant="ghost" size="sm" disabled={!branches.length || Boolean(query.trim())}
        onClick={() => setExpanded(prev => {
          const next = new Set(prev);
          for (const {project} of branches) { if (allExpanded) next.delete(String(project.id)); else next.add(String(project.id)); }
          return next;
        })}>{allExpanded ? "Collapse all" : "Expand all"}</Button>
      <TaskFilterMenu filter={filter} onChange={setFilter} scope={scope} />
      <ProjectsDisplayMenu display={display} onChange={setDisplay} />
    </TaskToolbar>
    <div className="min-h-0 flex-1">
      {!loaded ? <p className="px-6 py-16 text-center text-xs text-muted-foreground">Loading…</p> :
        <ProjectsIndexTable branches={branches} tasks={tasks} projects={projects} projectById={projectById}
          tags={tags} tagById={tagById} expanded={expanded} onToggle={toggle} query={query}
          empty={empty} sort={sort} onSort={setSort} group={display.group} subjects={bandSubjects} actions={actions} taskActions={taskActions} />}
    </div>
  </div>;
}
