import { sqliteUtcToMs, startOfDay } from "@/lib/format/format";
import { addDays, startOfWeek } from "@/lib/planning/calendar/dates";
import type { DbProject, DbTaskWithProject, ProjectColumn } from "@/lib/planning/projects";
import { UNIVERSAL_COLUMNS, universalColumnOf } from "./universalTasks";

/**
 * The universal Tasks view's filters, as plain data. The page holds the state
 * and `TaskFilters.tsx` draws the Filter menu and its chips; filtering is {@link matchesFilter}
 * over the one `getAllTasks` list, not a query per filter.
 */

export type DueFilter = "any" | "overdue" | "today" | "week" | "undated" | "custom";

/** The Custom due range: local-midnight epoch ms of the first and last day
 *  wanted, either end open. The last day counts whole. */
export interface DueRange {
  from: number | null;
  to: number | null;
}

export const NO_DUE_RANGE: DueRange = { from: null, to: null };

/** A project filter value: a project id, or tasks in no project. */
export type ProjectChoice = number | "unfiled";

/** How the picked tags select: a task holding any of them, all of them, or none. */
export type TagMode = "any" | "all" | "none";

export interface TaskFilter {
  /** Selected {@link UNIVERSAL_COLUMNS} ids; empty means Any and shows all columns. */
  status: readonly string[];
  /** The status chip reads "is not": the picked statuses are left out. */
  statusNot: boolean;
  /** Any of these; empty is every project. */
  projects: readonly ProjectChoice[];
  projectNot: boolean;
  /** `"personal"` is no subject at all; otherwise a subject code. */
  subject: "any" | "personal" | string;
  /** Include tasks belonging to archived projects. */
  showArchived: boolean;
  due: DueFilter;
  /** Read only while `due` is `"custom"`; the controls keep it
   *  {@link normaliseRange}d. */
  dueRange: DueRange;
  /** Registry tag ids, matched by {@link TagMode}; empty is every task. */
  tags: readonly number[];
  tagMode: TagMode;
}

export const DEFAULT_FILTER: TaskFilter = {
  status: [],
  statusNot: false,
  projects: [],
  projectNot: false,
  subject: "any",
  showArchived: false,
  due: "any",
  dueRange: NO_DUE_RANGE,
  tags: [],
  tagMode: "any",
};

/** The fields a filter can narrow by, one chip each. */
export type FilterField = "status" | "tags" | "project" | "subject" | "due" | "archived";

/** Which fields narrow the list, in the order their chips are drawn. Custom
 *  due counts before either end is set. */
export function appliedFields(filter: TaskFilter): FilterField[] {
  const fields: FilterField[] = [];
  if (filter.status.length) fields.push("status");
  if (filter.tags.length) fields.push("tags");
  if (filter.projects.length) fields.push("project");
  if (filter.subject !== "any") fields.push("subject");
  if (filter.due !== "any") fields.push("due");
  if (filter.showArchived) fields.push("archived");
  return fields;
}

/** The filter without `field`, its operator back to the default too. */
export function clearField(filter: TaskFilter, field: FilterField): TaskFilter {
  switch (field) {
    case "status": return { ...filter, status: [], statusNot: false };
    case "tags": return { ...filter, tags: [], tagMode: "any" };
    case "project": return { ...filter, projects: [], projectNot: false };
    case "subject": return { ...filter, subject: "any" };
    case "due": return { ...filter, due: "any", dueRange: NO_DUE_RANGE };
    case "archived": return { ...filter, showArchived: false };
  }
}

export function isDefaultFilter(filter: TaskFilter): boolean {
  return appliedFields(filter).length === 0;
}

/** Filter's `(n)`: how many chips the filter draws. */
export function activeFilterCount(filter: TaskFilter): number {
  return appliedFields(filter).length;
}

export function isFiltered(filter: TaskFilter): boolean {
  return activeFilterCount(filter) > 0;
}

/** Empty means Any: picking one starts a selection, clearing the last
 *  restores Any. Kept in board order. */
export function toggleStatusFilter(status: readonly string[], id: string, columns: readonly ProjectColumn[] = UNIVERSAL_COLUMNS): readonly string[] {
  const next = status.includes(id) ? status.filter((value) => value !== id) : [...status, id];
  return next.length ? columns.filter((c) => next.includes(c.id)).map((c) => c.id) : DEFAULT_FILTER.status;
}

/** Adds (`on`) or removes a project; adding an archived one shows archived
 *  projects' tasks, or it would select nothing. */
export function pickProject(filter: TaskFilter, choice: ProjectChoice, on: boolean, archived: ReadonlySet<number> = new Set()): TaskFilter {
  const projects = on ? [...filter.projects.filter((p) => p !== choice), choice] : filter.projects.filter((p) => p !== choice);
  const reveal = on && typeof choice === "number" && archived.has(choice);
  return { ...filter, projects, projectNot: projects.length ? filter.projectNot : false, showArchived: filter.showArchived || reveal };
}

/** Adds (`on`) or removes a tag; the last one gone resets the mode. */
export function pickTag(filter: TaskFilter, id: number, on: boolean): TaskFilter {
  const tags = on ? [...filter.tags.filter((t) => t !== id), id] : filter.tags.filter((t) => t !== id);
  return { ...filter, tags, tagMode: tags.length ? filter.tagMode : "any" };
}

export function filteredColumns(filter: TaskFilter, columns: readonly ProjectColumn[] = UNIVERSAL_COLUMNS): readonly ProjectColumn[] {
  if (filter.status.length === 0) return columns;
  return columns.filter((c) => filter.status.includes(c.id) !== filter.statusNot);
}

/** Whether an item, `held` saying which tag ids it carries, passes the picked `tags` under `mode`. */
export function matchesTags(held: (id: number) => boolean, tags: readonly number[], mode: TagMode): boolean {
  if (tags.length === 0) return true;
  if (mode === "all") return tags.every(held);
  const any = tags.some(held);
  return mode === "none" ? !any : any;
}

/** `now` is passed in so one pass over the list reads one clock. */
export function matchesFilter(
  task: DbTaskWithProject,
  filter: TaskFilter,
  projectById: Map<number, DbProject>,
  now: number,
  project?: DbProject,
): boolean {
  if (!project && !filter.showArchived && task.project_id != null && projectById.get(task.project_id)?.status === "archived") return false;
  if (filter.status.length > 0 &&
    filter.status.includes(project ? task.column_id : universalColumnOf(task, projectById).id) === filter.statusNot) return false;

  if (filter.projects.length > 0 && filter.projects.includes(task.project_id ?? "unfiled") === filter.projectNot) return false;

  if (filter.subject === "personal") {
    if (task.project_subject_code != null) return false;
  } else if (filter.subject !== "any") {
    if (task.project_subject_code !== filter.subject) return false;
  }

  if (!matchesTags((id) => task.tag_ids.includes(id), filter.tags, filter.tagMode)) return false;

  return matchesDue(task.due_at, filter.due, now, filter.dueRange);
}

/** A range whose ends are the wrong way round is swapped, so picking a
 *  From after the To (or the reverse) keeps both days. Ends snap to local
 *  midnight. */
export function normaliseRange({ from, to }: DueRange): DueRange {
  const day = (ms: number | null) => (ms == null ? null : startOfDay(new Date(ms)).getTime());
  const a = day(from);
  const b = day(to);
  return a != null && b != null && a > b ? { from: b, to: a } : { from: a, to: b };
}

/** Parsed, not string-compared: `due_at` may be ISO or SQLite's format (see
 *  `dueCmp` in `taskSort.ts`). "This week" is the calendar's week
 *  (`startOfWeek`), not a rolling seven days. Custom is the whole days
 *  `range` names, local time, either end open; with neither end it is Any
 *  time, and any range excludes an undated task. */
export function matchesDue(
  dueAt: string | null,
  due: DueFilter,
  now: number,
  range: DueRange = NO_DUE_RANGE,
): boolean {
  if (due === "any") return true;
  const ms = sqliteUtcToMs(dueAt);
  if (due === "custom") {
    const { from, to } = normaliseRange(range);
    if (from == null && to == null) return true;
    if (ms == null) return false;
    return (from == null || ms >= from) && (to == null || ms < addDays(new Date(to), 1).getTime());
  }
  if (due === "undated") return ms == null;
  if (ms == null) return false;
  if (due === "overdue") return ms < now;
  const today = new Date(now);
  if (due === "today") {
    const from = startOfDay(today).getTime();
    return ms >= from && ms < addDays(today, 1).getTime();
  }
  const from = startOfWeek(today).getTime();
  return ms >= from && ms < addDays(startOfWeek(today), 7).getTime();
}
