import type { Proposal, ProposalState } from "@/lib/harness/proposals";
import type { DbProjectTask } from "@/lib/planning/projects";
import { effectiveChanges, equal, included, object, rows, type Row } from "@/components/markdown/openui/proposals/model";

/**
 * What a card in the dock's thread would do, or just did, to one task of the
 * list: the row's mark (`PendingMark`). docs/projects.md, "Marks on the rows".
 */
export type PendingChange =
  | {
      kind: "change";
      /** Applied: the mark turns solid until the next send or minimise. */
      applied: boolean;
      /** The new due date as stored, `null` when it is cleared; absent when unchanged. */
      due?: string | null;
      /** The new status column's id, when it moves. */
      column?: string;
      added: string[];
      removed: string[];
      /** Any other changed field, by its card name. */
      other: string[];
    }
  | { kind: "delete"; applied: false }
  | { kind: "subtasks"; applied: boolean; count: number };

/** The task as the list holds it, with its tags by name (null: not all known). */
export interface MarkedTask {
  task: Pick<DbProjectTask, "id" | "title" | "body" | "due_at" | "starts_at" | "estimate_minutes" | "column_id" | "project_id">;
  tags: string[] | null;
}

/** A card's field read off the list's task, as `proposal_inspect` names it.
 *  `undefined`: the list doesn't hold it, so it is not compared. */
function current({ task, tags }: MarkedTask, key: string): unknown {
  switch (key) {
    case "title": return task.title;
    case "body": return task.body;
    case "due": return task.due_at;
    case "starts": return task.starts_at;
    case "estimate": return task.estimate_minutes;
    case "column": return task.column_id;
    case "project": return task.project_id;
    case "tags": return tags ?? undefined;
    default: return undefined;
  }
}

const sameTags = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) && equal(a.map((t) => String(t).toLowerCase()).sort(), b.map((t) => String(t).toLowerCase()).sort());

/** Whether every field of `values` the list holds matches the task. */
function matches(values: Row, task: MarkedTask): boolean {
  return Object.entries(values).every(([key, value]) => {
    const now = current(task, key);
    if (now === undefined) return true;
    return key === "tags" ? sameTags(value, now) : equal(value, now);
  });
}

/** A card counts while it waits (`pending`), or once applied (`created`)
 *  until the dock settles it: the next send or minimise (`settled`, the
 *  `updated_at` it was settled at, so a card applied again marks again). */
function live(row: Proposal, thread: number, settled: Readonly<Record<string, string>>): boolean {
  if (row.thread_id !== thread) return false;
  return row.status === "pending" || (row.status === "created" && settled[row.id] !== row.updated_at);
}

/** Newest first, so a later card's word on a task wins; waiting before applied. */
function ordered(proposals: Record<string, Proposal>, thread: number, settled: Readonly<Record<string, string>>): Proposal[] {
  return Object.values(proposals)
    .filter((row) => live(row, thread, settled))
    .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || b.item_id - a.item_id || b.block - a.block);
}

/**
 * The mark for `task` from the cards of `thread`: a `TaskChanges` row (its
 * included rows only, read from the live draft, so unticking clears it), a
 * `DeleteTasks` row, or new subtasks under it. A waiting change whose `from`
 * no longer matches the task (changed since) marks nothing: Apply would
 * refuse it. An applied one marks while the task holds its `to` (or, before
 * the list reloads, still its `from`).
 */
export function pendingChange(
  proposals: Record<string, Proposal>,
  drafts: Record<string, ProposalState>,
  thread: number | null,
  settled: Readonly<Record<string, string>>,
  task: MarkedTask,
): PendingChange | null {
  if (thread == null) return null;
  const id = task.task.id;
  for (const card of ordered(proposals, thread, settled)) {
    const state = card.status === "pending" ? drafts[card.id] ?? card.state : card.state;
    const applied = card.status === "created";
    if (card.kind === "TaskChanges") {
      const row = rows(state.changes).find((change) => change.id === id);
      if (!row || !included(row)) continue;
      const to = effectiveChanges(row);
      if (!Object.keys(to).length) continue;
      const from = object(row.from);
      if (applied ? !matches(to, task) && !matches(from, task) : !matches(from, task)) continue;
      const before = Array.isArray(from.tags) ? from.tags.map(String) : task.tags ?? [];
      const after = Array.isArray(to.tags) ? to.tags.map(String) : null;
      return {
        kind: "change",
        applied,
        ...("due" in to && { due: typeof to.due === "string" ? to.due : null }),
        ...(typeof to.column === "string" && { column: to.column }),
        added: after ? after.filter((t) => !before.includes(t)) : [],
        removed: after ? before.filter((t) => !after.includes(t)) : [],
        other: Object.keys(to).filter((key) => !["due", "column", "tags"].includes(key)),
      };
    }
    if (card.kind === "DeleteTasks" && !applied) {
      if (rows(state.tasks).some((row) => row.id === id && included(row))) return { kind: "delete", applied: false };
    }
    if (card.kind === "NewTasks") {
      const under = rows(state.items).filter((item) => item.task === id && included(item));
      const count = under.reduce((n, item) => n + rows(item.subtasks).filter(included).length, 0);
      if (count) return { kind: "subtasks", applied, count };
    }
  }
  return null;
}

/** Whether a card waits in `thread`: the closed dock's dot. */
export function cardWaiting(proposals: Record<string, Proposal>, thread: number | null): boolean {
  return thread != null && Object.values(proposals).some((row) => row.thread_id === thread && row.status === "pending");
}

/** The applied cards of `thread` the dock settles on a send or minimise, by id
 *  with the `updated_at` they were applied at. */
export function appliedCards(proposals: Record<string, Proposal>, thread: number | null): Record<string, string> {
  if (thread == null) return {};
  return Object.fromEntries(Object.values(proposals).filter((row) => row.thread_id === thread && row.status === "created").map((row) => [row.id, row.updated_at]));
}
