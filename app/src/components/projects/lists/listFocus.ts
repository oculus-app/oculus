import type { DbProjectTask } from "@/lib/planning/projects";
import type { ListEntry } from "../tasks/taskTree";

/**
 * The places the Tasks list's focus can rest, in visual order: each band
 * (when the list is banded), then its rows while it is open: a task, a
 * context parent, the subtasks drawn under a parent while that is unfolded.
 * Keys are unique within the list; a task under two tags has a row in each.
 */
export type ListStop<T extends DbProjectTask = DbProjectTask> =
  | { kind: "band"; key: string; group: string; open: boolean }
  | { kind: "row"; key: string; group: string; task: T; context: boolean; fold?: { open: boolean } };

export interface StopSection<T extends DbProjectTask> {
  /** The group's key. */
  key: string;
  /** Drawn under a band (any grouping but None). */
  banded: boolean;
  open: boolean;
  entries: ListEntry<T>[];
}

export const bandStop = (group: string) => `band:${group}`;
export const rowStop = (group: string, id: number, context = false) => `${group}/${context ? "c" : "t"}${id}`;
/** The task a non-context row key names, or null for a band's or a context parent's. */
export const rowTaskId = (key: string) => {
  const id = /\/t(\d+)$/.exec(key)?.[1];
  return id == null ? null : Number(id);
};

/** The task any row key names (context parents included), or null for a band. */
export const anyRowTaskId = (key: string) => {
  const id = /\/[tc](\d+)$/.exec(key)?.[1];
  return id == null ? null : Number(id);
};

/** `childrenOpen` says whether a non-context parent's subtasks are drawn. */
export function listStops<T extends DbProjectTask>(
  sections: readonly StopSection<T>[],
  childrenOpen: (task: T) => boolean,
): ListStop<T>[] {
  const stops: ListStop<T>[] = [];
  for (const section of sections) {
    const group = section.key;
    if (section.banded) stops.push({ kind: "band", key: bandStop(group), group, open: section.open });
    if (section.banded && !section.open) continue;
    for (const { task, context, children } of section.entries) {
      const open = children.length > 0 && (context || childrenOpen(task));
      const fold = children.length > 0 && !context ? { open } : undefined;
      stops.push({ kind: "row", key: rowStop(group, task.id, context), group, task, context, fold });
      if (open) for (const child of children) stops.push({ kind: "row", key: rowStop(group, child.id), group, task: child, context: false });
    }
  }
  return stops;
}

/** What the list remembers of its focus, so it can follow a row that moved. */
export interface FocusMark {
  key: string;
  group: string;
  /** The task, for a row that is not a context parent. */
  taskId?: number;
}

export function focusMark(stop: ListStop): FocusMark {
  return { key: stop.key, group: stop.group, taskId: stop.kind === "row" && !stop.context ? stop.task.id : undefined };
}

/**
 * The stop `mark` now names: itself; else the task's row wherever it went (a
 * status change moves it to another band); else its band, when a fold hid
 * the row; else none.
 */
export function resolveFocus<T extends DbProjectTask>(stops: readonly ListStop<T>[], mark: FocusMark | null): ListStop<T> | null {
  if (!mark) return null;
  return (
    stops.find((s) => s.key === mark.key) ??
    (mark.taskId != null ? stops.find((s) => s.kind === "row" && !s.context && s.task.id === mark.taskId) : undefined) ??
    stops.find((s) => s.key === bandStop(mark.group)) ??
    null
  );
}

/** One step up (-1) or down (+1), stopping at the ends. From no focus, either
 *  step lands on the first task row (the first band when every band is folded). */
export function stepFocus<T extends DbProjectTask>(stops: readonly ListStop<T>[], from: string | null, delta: 1 | -1): ListStop<T> | null {
  if (stops.length === 0) return null;
  const at = from == null ? -1 : stops.findIndex((s) => s.key === from);
  if (at < 0) return stops.find((s) => s.kind === "row") ?? stops[0];
  return stops[Math.min(stops.length - 1, Math.max(0, at + delta))];
}
