import { expect, test } from "bun:test";
import {
  deleteTargets,
  planDue,
  planRefile,
  planStatus,
  skipLine,
  statusChoices,
  tagMarks,
  tagWrites,
} from "@/components/projects/lists/bulkEdit";
import type { DbProject } from "@/lib/planning/projects";
import { project, task } from "./fixtures";

// Project 2's board has no done column; project 3's statuses are its own.
const P1 = project(1, "One");
const P2 = project(2, "No done", { columns: [{ id: "idea", name: "Idea", kind: "backlog" }, { id: "work", name: "Work", kind: "active" }] });
const P3 = project(3, "Custom", { columns: [{ id: "q", name: "Queued", kind: "backlog" }, { id: "w", name: "Writing", kind: "active" }, { id: "f", name: "Filed", kind: "done" }] });
const BY_ID = new Map<number, DbProject>([[1, P1], [2, P2], [3, P3]]);

test("one board: its own columns, the shared column checked", () => {
  const tasks = [task({ project_id: 3, column_id: "w" }), task({ project_id: 3, column_id: "w" })];
  const choices = statusChoices(tasks, BY_ID);
  expect(choices.sameBoard).toBe(true);
  expect(choices.columns.map((c) => c.name)).toEqual(["Queued", "Writing", "Filed"]);
  expect(choices.value).toBe("w");
  expect(statusChoices([tasks[0], task({ project_id: 3, column_id: "q" })], BY_ID).value).toBeNull();
});

test("several boards: the universal five, checked only when every task resolves to the same one", () => {
  const tasks = [task({ project_id: 1, column_id: "doing" }), task({ project_id: 3, column_id: "w" })];
  const choices = statusChoices(tasks, BY_ID);
  expect(choices.sameBoard).toBe(false);
  expect(choices.columns.map((c) => c.id)).toEqual(["backlog", "todo", "doing", "done", "canceled"]);
  // Project 3's last active column is In progress's kind home.
  expect(choices.value).toBe("doing");
  expect(statusChoices([...tasks, task({ project_id: null, column_id: "todo" })], BY_ID).value).toBeNull();
});

test("a universal pick resolves on each task's own board; one with no column of that kind is skipped", () => {
  const a = task({ project_id: 1, column_id: "todo" });
  const b = task({ project_id: 2, column_id: "work" });
  const c = task({ project_id: 3, column_id: "q" });
  const d = task({ project_id: 1, column_id: "done" });
  const plan = planStatus([a, b, c, d], BY_ID, "done", false);
  expect(plan.writes.map((w) => [w.task.id, w.columnId])).toEqual([[a.id, "done"], [c.id, "f"]]);
  expect(plan.skipped).toEqual([b]);
  expect(skipLine("status", 1)).toBe("1 task has no such column");
  expect(skipLine("status", 2)).toBe("2 tasks have no such column");
});

test("one board: the pick is that board's column id, and a task already there writes nothing", () => {
  const a = task({ project_id: 3, column_id: "q" });
  const b = task({ project_id: 3, column_id: "f" });
  expect(planStatus([a, b], BY_ID, "f", true)).toEqual({ writes: [{ task: a, columnId: "f" }], skipped: [] });
});

test("tags: every task's are checked, some tasks' are mixed, none's are neither", () => {
  const marks = tagMarks([task({ tag_ids: [1, 2] }), task({ tag_ids: [1, 3] }), task({ tag_ids: [1] })]);
  expect(marks.all).toEqual(["1"]);
  expect(marks.some.sort()).toEqual(["2", "3"]);
  expect(tagMarks([task(), task()])).toEqual({ all: [], some: [] });
});

test("a tag toggles on for every task that lacks it, or off for every task that has it", () => {
  const a = task({ tag_ids: [1, 2] });
  const b = task({ tag_ids: [3] });
  expect(tagWrites([a, b], 2, true)).toEqual([{ task: b, tagIds: [3, 2] }]);
  expect(tagWrites([a, b], 2, false)).toEqual([{ task: a, tagIds: [1] }]);
  expect(tagWrites([a, b], 9, false)).toEqual([]);
});

test("refiling skips sub-tasks and tasks already in that project", () => {
  const top = task({ project_id: 1 });
  const there = task({ project_id: 3 });
  const sub = task({ project_id: 1, parent_id: 99 });
  expect(planRefile([top, there, sub], 3)).toEqual({ writes: [top], skipped: [sub] });
  expect(skipLine("project", 1)).toBe("1 sub-task stays with its parent");
});

test("a due date on or before a task's start skips that task only", () => {
  const free = task({ starts_at: null });
  const late = task({ starts_at: "2026-12-20" });
  const early = task({ starts_at: "2026-12-01" });
  const plan = planDue([free, late, early], new Date(2026, 11, 10, 23, 59).toISOString());
  expect(plan.writes).toEqual([free, early]);
  expect(plan.skipped).toEqual([late]);
  // Removing a due date is never refused; tasks with none are left alone.
  expect(planDue([free, task({ due_at: "2026-12-12" })], null).writes.length).toBe(1);
});

test("a sub-task whose parent is deleted too is not deleted again", () => {
  const parent = task({ id: 500 });
  const kid = task({ id: 501, parent_id: 500 });
  const loose = task({ id: 502, parent_id: 77 });
  expect(deleteTargets([parent, kid, loose])).toEqual([parent, loose]);
});
