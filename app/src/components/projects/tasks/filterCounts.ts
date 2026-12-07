import type { DbProject, DbTaskWithProject } from "@/lib/planning/projects";
import { matchesFilter, type TaskFilter } from "./filterRules";
import { universalColumnOf } from "./universalTasks";

/**
 * Counts each field's values against the other fields, as Filter's values
 * show them: what picking that value would list. Choosing a subject clears
 * the projects; choosing an archived project includes archives. `project`
 * scopes the count to one board, whose own column ids are the statuses.
 */
export function taskFilterCounts(
  tasks: readonly DbTaskWithProject[],
  filter: TaskFilter,
  projectById: Map<number, DbProject>,
  now: number,
  project?: DbProject,
) {
  const projects = new Map<number | null, number>();
  const subjects = new Map<string | null, number>();
  const statuses = new Map<string, number>();
  const tags = new Map<number, number>();
  const projectFilter: TaskFilter = { ...filter, projects: [], projectNot: false, showArchived: true };
  const subjectFilter: TaskFilter = { ...filter, projects: [], projectNot: false, subject: "any" };
  const statusFilter: TaskFilter = { ...filter, status: [], statusNot: false };
  const tagFilter: TaskFilter = { ...filter, tags: [], tagMode: "any" };
  const bump = <K,>(map: Map<K, number>, key: K) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const task of tasks) {
    if (!project && matchesFilter(task, projectFilter, projectById, now)) bump(projects, task.project_id);
    if (!project && matchesFilter(task, subjectFilter, projectById, now)) bump(subjects, task.project_subject_code);
    if (matchesFilter(task, statusFilter, projectById, now, project)) {
      bump(statuses, project ? task.column_id : universalColumnOf(task, projectById).id);
    }
    if (matchesFilter(task, tagFilter, projectById, now, project)) for (const id of task.tag_ids) bump(tags, id);
  }
  return { projects, subjects, statuses, tags };
}

export type TaskFilterCounts = ReturnType<typeof taskFilterCounts>;

/** A new subject clears the projects, which belong to the old one. */
export function pickSubjectFilter(filter: TaskFilter, subject: TaskFilter["subject"]): TaskFilter {
  return subject === filter.subject ? filter : { ...filter, subject, projects: [], projectNot: false };
}
