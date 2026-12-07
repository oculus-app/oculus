import { dateConflict } from "@/components/ui/picker/datePicks";
import { boardOf, type DbProject, type DbTaskWithProject, type ProjectColumn } from "@/lib/planning/projects";
import { storedDate } from "../fields/DateTimePanel";
import { columnForUniversal, projectOf, UNIVERSAL_COLUMNS, universalColumnOf } from "../tasks/universalTasks";

/**
 * What a pick from the selection bar writes to each selected task, and which
 * tasks it must pass over (docs/projects.md#selection-and-the-bar). Pure, so
 * the bar and the row menu agree and the rules are tested without a DOM.
 */

type Task = DbTaskWithProject;

/** The one value every task has, else `undefined`. */
export function sharedValue<T>(tasks: readonly Task[], get: (task: Task) => T): T | undefined {
  if (tasks.length === 0) return undefined;
  const first = get(tasks[0]);
  return tasks.every((task) => get(task) === first) ? first : undefined;
}

export interface StatusChoices {
  columns: readonly ProjectColumn[];
  /** Every task is on one board, so the columns are that board's. */
  sameBoard: boolean;
  /** Checked only when every task is in it. */
  value: string | null;
}

/** The selection's board when it has one, else the universal four, each task
 *  resolving a pick against its own board ({@link planStatus}). */
export function statusChoices(tasks: readonly Task[], projectById: Map<number, DbProject>): StatusChoices {
  const sameBoard = tasks.length > 0 && sharedValue(tasks, (t) => t.project_id) !== undefined;
  if (sameBoard) {
    return { columns: boardOf(projectOf(tasks[0], projectById)), sameBoard, value: sharedValue(tasks, (t) => t.column_id) ?? null };
  }
  return { columns: UNIVERSAL_COLUMNS, sameBoard, value: sharedValue(tasks, (t) => universalColumnOf(t, projectById).id) ?? null };
}

export interface Plan<W> {
  writes: W[];
  skipped: Task[];
}

/** A task already in the column writes nothing; one whose board has no
 *  column of the picked kind is skipped. */
export function planStatus(
  tasks: readonly Task[],
  projectById: Map<number, DbProject>,
  pick: string,
  sameBoard: boolean,
): Plan<{ task: Task; columnId: string }> {
  const plan: Plan<{ task: Task; columnId: string }> = { writes: [], skipped: [] };
  for (const task of tasks) {
    const columnId = sameBoard ? pick : columnForUniversal(task, projectById, pick)?.id;
    if (columnId == null) plan.skipped.push(task);
    else if (columnId !== task.column_id) plan.writes.push({ task, columnId });
  }
  return plan;
}

/** Tag ids (as picker ids) every task has, and those only some have. */
export function tagMarks(tasks: readonly Task[]): { all: string[]; some: string[] } {
  const count = new Map<number, number>();
  for (const task of tasks) for (const id of new Set(task.tag_ids)) count.set(id, (count.get(id) ?? 0) + 1);
  const all: string[] = [];
  const some: string[] = [];
  for (const [id, n] of count) (n === tasks.length ? all : some).push(String(id));
  return { all, some };
}

/** Adds the tag to every task (`on`) or removes it from every task; only the
 *  tasks that change are written. */
export function tagWrites(tasks: readonly Task[], tagId: number, on: boolean): { task: Task; tagIds: number[] }[] {
  return tasks.flatMap((task) => {
    const has = task.tag_ids.includes(tagId);
    if (has === on) return [];
    return [{ task, tagIds: on ? [...task.tag_ids, tagId] : task.tag_ids.filter((id) => id !== tagId) }];
  });
}

/** A sub-task lives in its parent's project, so it is skipped. */
export function planRefile(tasks: readonly Task[], projectId: number | null): Plan<Task> {
  const plan: Plan<Task> = { writes: [], skipped: [] };
  for (const task of tasks) {
    if (task.parent_id != null) plan.skipped.push(task);
    else if (task.project_id !== projectId) plan.writes.push(task);
  }
  return plan;
}

/** A due date on or before a task's start is refused for that task. */
export function planDue(tasks: readonly Task[], dueAt: string | null): Plan<Task> {
  const plan: Plan<Task> = { writes: [], skipped: [] };
  const due = dueAt == null ? null : storedDate(dueAt).current;
  for (const task of tasks) {
    const start = storedDate(task.starts_at).current?.getTime() ?? null;
    if (due && dateConflict("due", due, start)) plan.skipped.push(task);
    // Stored and picked instants differ in format, so only "none to none" is skipped as unchanged.
    else if (dueAt != null || task.due_at != null) plan.writes.push(task);
  }
  return plan;
}

/** The bar's line for the tasks a pick passed over. */
export function skipLine(kind: "status" | "project" | "due", n: number): string {
  const one = n === 1;
  if (kind === "status") return one ? "1 task has no such column" : `${n} tasks have no such column`;
  if (kind === "project") return one ? "1 sub-task stays with its parent" : `${n} sub-tasks stay with their parents`;
  return one ? "1 task starts on or after that date" : `${n} tasks start on or after that date`;
}

/** Selected sub-tasks whose parent is selected too go with it, so deleting
 *  them again would fail; only the rest are deleted. */
export function deleteTargets(tasks: readonly Task[]): Task[] {
  const ids = new Set(tasks.map((t) => t.id));
  return tasks.filter((t) => t.parent_id == null || !ids.has(t.parent_id));
}
