import { expect, test } from "bun:test";
import { focusMark, listStops, resolveFocus, stepFocus, type ListStop, type StopSection } from "@/components/projects/lists/listFocus";
import { listEntries } from "@/components/projects/tasks/taskTree";
import type { DbTaskWithProject } from "@/lib/planning/projects";
import { task } from "./fixtures";

const parent = task({ id: 1, title: "Parent", column_id: "doing" });
const kidA = task({ id: 2, parent_id: 1, column_id: "doing" });
const kidB = task({ id: 3, parent_id: 1, column_id: "todo" });
const lone = task({ id: 4, column_id: "todo" });
const all = new Map([parent, kidA, kidB, lone].map((t) => [t.id, t]));

const section = (key: string, tasks: DbTaskWithProject[], open = true, banded = true): StopSection<DbTaskWithProject> =>
  ({ key, banded, open, entries: listEntries(tasks, all, true) });
const keys = (stops: ListStop[]) => stops.map((s) => s.key);
const sections = (doingOpen = true) => [section("doing", [parent, kidA], doingOpen), section("todo", [kidB, lone])];

test("bands and rows in visual order: a parent's subtasks under it, a context parent before its child", () => {
  expect(keys(listStops(sections(), () => true))).toEqual([
    "band:doing", "doing/t1", "doing/t2",
    "band:todo", "todo/c1", "todo/t3", "todo/t4",
  ]);
});

test("a folded band keeps its band and drops its rows; a folded parent drops its subtasks", () => {
  expect(keys(listStops(sections(false), () => true))).toEqual(["band:doing", "band:todo", "todo/c1", "todo/t3", "todo/t4"]);
  const stops = listStops(sections(), (t) => t.id !== 1);
  expect(keys(stops)).toEqual(["band:doing", "doing/t1", "band:todo", "todo/c1", "todo/t3", "todo/t4"]);
  // A context parent's children are always drawn and it has no fold of its own.
  expect(stops.find((s) => s.key === "doing/t1")).toMatchObject({ fold: { open: false } });
  expect(stops.find((s) => s.key === "todo/c1")).toMatchObject({ context: true, fold: undefined });
});

test("unbanded, only rows", () => {
  expect(keys(listStops([section("all", [parent, kidA, lone], true, false)], () => true))).toEqual(["all/t1", "all/t2", "all/t4"]);
});

test("steps stop at the ends; from nothing the first step lands on the first row", () => {
  const stops = listStops(sections(), () => true);
  expect(stepFocus(stops, null, 1)?.key).toBe("doing/t1");
  expect(stepFocus(stops, null, -1)?.key).toBe("doing/t1");
  expect(stepFocus(stops, "doing/t2", 1)?.key).toBe("band:todo");
  expect(stepFocus(stops, "band:todo", -1)?.key).toBe("doing/t2");
  expect(stepFocus(stops, "todo/t4", 1)?.key).toBe("todo/t4");
  expect(stepFocus(stops, "band:doing", -1)?.key).toBe("band:doing");
  // Every band folded: the first band.
  const folded = listStops([section("doing", [parent], false), section("todo", [lone], false)], () => true);
  expect(stepFocus(folded, null, 1)?.key).toBe("band:doing");
  expect(stepFocus([], null, 1)).toBeNull();
});

test("focus follows a task that moved band, falls back to its band when folded away, else clears", () => {
  const stops = listStops(sections(), () => true);
  const mark = focusMark(stops.find((s) => s.key === "todo/t4")!);
  // Moved to Doing.
  const moved = listStops([section("doing", [parent, kidA, { ...lone, column_id: "doing" }]), section("todo", [kidB])], () => true);
  expect(resolveFocus(moved, mark)?.key).toBe("doing/t4");
  // Its band folded.
  const folded = listStops([section("doing", [parent, kidA]), section("todo", [kidB, lone], false)], () => true);
  expect(resolveFocus(folded, mark)?.key).toBe("band:todo");
  expect(resolveFocus(listStops([section("doing", [parent])], () => true), mark)).toBeNull();
  // A context parent is not followed by its task id.
  const context = focusMark(stops.find((s) => s.key === "todo/c1")!);
  expect(context.taskId).toBeUndefined();
});
