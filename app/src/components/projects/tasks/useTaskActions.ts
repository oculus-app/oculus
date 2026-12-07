import { useCallback, useMemo } from "react";
import type { DbTaskWithProject } from "@/lib/planning/projects";
import { batchProjectsUpdates, createTaskTag } from "@/lib/planning/projects";
import { useProjectsStore } from "@/stores/planning/projectsStore";
import { appendNeighbour } from "./universalTasks";
import type { CellActions } from "../lists/TaskCells";

type Task = DbTaskWithProject;

/**
 * The selection bar's writes, task by task through the same store calls as a
 * row's cells, with one re-read after the last (`batchProjectsUpdates`). A
 * failed write does not stop the rest; the promise then rejects with what
 * failed, for the bar to say.
 */
export interface BulkActions {
  moveAll: (moves: { task: Task; columnId: string }[]) => Promise<void>;
  tagAll: (writes: { task: Task; tagIds: number[] }[]) => Promise<void>;
  refileAll: (tasks: Task[], projectId: number | null) => Promise<void>;
  dueAll: (tasks: Task[], dueAt: string | null) => Promise<void>;
  deleteAll: (tasks: Task[]) => Promise<void>;
}

export type TaskActions = CellActions & BulkActions;

async function writeEach<T>(items: readonly T[], write: (item: T) => Promise<void>): Promise<void> {
  await batchProjectsUpdates(async () => {
    const failed: unknown[] = [];
    for (const item of items) {
      try {
        await write(item);
      } catch (e) {
        failed.push(e);
      }
    }
    if (failed.length === 0) return;
    const why = failed[0] instanceof Error ? failed[0].message : String(failed[0]);
    const which = items.length === 1 ? "Not changed" : `${failed.length} of ${items.length} not changed`;
    throw new Error(`${which}: ${why}`);
  });
}

/** Status, tags, due date and refiling shared by every table that renders task rows. */
export function useTaskActions(tasks: Task[]): TaskActions {
  const moveTask = useProjectsStore((s) => s.moveTask);
  const updateTask = useProjectsStore((s) => s.updateTask);
  const refileTask = useProjectsStore((s) => s.refileTask);
  const deleteTask = useProjectsStore((s) => s.deleteTask);
  /** A drag or a status pick. Appends to the destination column (there is no
   *  manual order here), computed against the whole list, not the filtered one:
   *  a hidden neighbour is still a neighbour for `position`. */
  const move = useCallback(
    (task: Task, columnId: string) => {
      const before = appendNeighbour(tasks, task, columnId);
      moveTask(task.id, columnId, before, null).catch((e) => console.error("move task failed", e));
    },
    [moveTask, tasks],
  );

  /** From the table's Project cell; the whole write is `refileTask`'s. */
  const refile = useCallback(
    (task: Task, projectId: number | null) => {
      refileTask(task.id, projectId).catch((e) => console.error("refile task failed", e));
    },
    [refileTask],
  );

  /** Several tasks into one column stack in the order given: each appends
   *  after the one moved before it into the same project's column. */
  const moveAll = useCallback(
    (moves: { task: Task; columnId: string }[]) => {
      const tails = new Map<string, number | null>();
      return writeEach(moves, async ({ task, columnId }) => {
        const key = `${task.project_id}:${columnId}`;
        const before = tails.has(key) ? tails.get(key)! : appendNeighbour(tasks, task, columnId);
        await moveTask(task.id, columnId, before, null);
        tails.set(key, task.id);
      });
    },
    [moveTask, tasks],
  );

  return useMemo(
    () => ({
      onMove: move,
      onRefile: refile,
      onTags: (task: Task, tagIds: number[]) => {
        updateTask(task.id, { tagIds }).catch((e) => console.error("update task tags failed", e));
      },
      onCreateTag: (name: string) => createTaskTag(name),
      onDue: (task: Task, dueAt: string | null) => {
        updateTask(task.id, { dueAt }).catch((e) => console.error("update task due date failed", e));
      },
      moveAll,
      tagAll: (writes) => writeEach(writes, ({ task, tagIds }) => updateTask(task.id, { tagIds })),
      refileAll: (list, projectId) => writeEach(list, (task) => refileTask(task.id, projectId)),
      dueAll: (list, dueAt) => writeEach(list, (task) => updateTask(task.id, { dueAt })),
      deleteAll: (list) => writeEach(list, (task) => deleteTask(task.id)),
    }),
    [move, refile, moveAll, updateTask, refileTask, deleteTask],
  );
}
