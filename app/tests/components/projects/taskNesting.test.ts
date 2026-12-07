import { describe, expect, test } from "bun:test";
import { bucketDue, dueBucket, groupTasks } from "@/components/projects/tasks/taskGroups";
import { listEntries } from "@/components/projects/tasks/taskTree";
import { sortTasks } from "@/components/projects/tasks/taskSort";
import { DEFAULT_COLUMNS, type DbProject, type DbTaskWithProject } from "@/lib/planning/projects";
import { NO_PROJECTS, project, tag, task } from "./fixtures";

// Wednesday 14 Oct 2026, noon: the calendar week runs Mon 12 to Sun 18.
const NOW = new Date(2026, 9, 14, 12).getTime();
const ctx = { projectById: NO_PROJECTS, tags: [tag(1, "Exam"), tag(2, "Study")], now: NOW };
const byId = (list: DbTaskWithProject[]) => new Map(list.map((t) => [t.id, t]));
const shape = (list: DbTaskWithProject[], all = list, nested = true) =>
  listEntries(list, byId(all), nested).map((e) => [e.context ? `(${e.task.id})` : e.task.id, e.children.map((c) => c.id)]);

describe("nesting inside a group", () => {
  const q1 = task({ id: 1, column_id: "doing" });
  const g = task({ id: 2, parent_id: 1, column_id: "todo" });
  const h = task({ id: 3, parent_id: 1, column_id: "todo" });
  const lab = task({ id: 4, column_id: "doing" });
  const lab3 = task({ id: 5, parent_id: 4, column_id: "doing" });
  const all = [q1, g, h, lab, lab3];

  test("a parent in the group carries the children that share it; one that isn't is repeated as context", () => {
    const groups = groupTasks(all, "status", ctx);
    expect(groups.map((gr) => gr.label)).toEqual(["In progress", "Todo"]);
    expect(shape(groups[0].tasks, all)).toEqual([[1, []], [4, [5]]]);
    expect(shape(groups[1].tasks, all)).toEqual([["(1)", [2, 3]]]);
  });

  test("a context parent is not counted; a real parent is", () => {
    const groups = groupTasks(all, "status", ctx);
    expect(groups.map((gr) => gr.tasks.length)).toEqual([3, 2]);
  });

  test("a real parent sits where it sorts; a context parent where its first child does", () => {
    const parent = task({ id: 10, title: "B parent" });
    const early = task({ id: 11, parent_id: 10, title: "A child" });
    const other = task({ id: 12, title: "C other" });
    const sorted = sortTasks([parent, early, other], { key: "title", dir: "asc" }, NO_PROJECTS);
    expect(shape(sorted)).toEqual([[10, [11]], [12, []]]);
    const orphanFirst = sortTasks([early, other], { key: "title", dir: "asc" }, NO_PROJECTS);
    expect(shape(orphanFirst, [parent, early, other])).toEqual([["(10)", [11]], [12, []]]);
  });

  test("children keep the group's sort under their parent", () => {
    const sorted = sortTasks([q1, h, g], { key: "title", dir: "desc" }, NO_PROJECTS);
    expect(shape(sorted)).toEqual([[1, [3, 2]]]);
  });

  test("a child whose parent is filtered out sits under it as context; one with no parent at all stands alone", () => {
    expect(shape([g], all)).toEqual([["(1)", [2]]]);
    const stray = task({ id: 20, parent_id: 99 });
    expect(shape([stray], [stray])).toEqual([[20, []]]);
  });

  test("flat lists every task as its own line", () => {
    expect(shape([q1, g, h], all, false)).toEqual([[1, []], [2, []], [3, []]]);
  });
});

describe("groups", () => {
  test("status groups run furthest along first, Done last; empty groups appear only when asked", () => {
    const groups = groupTasks([task({ column_id: "done" }), task({ column_id: "backlog" })], "status", ctx);
    expect(groups.map((g) => g.label)).toEqual(["Planning", "Done"]);
    expect(groups.map((g) => g.preset)).toEqual([{ columnId: "backlog" }, { columnId: "done" }]);
    const all = groupTasks([task({ column_id: "done" })], "status", { ...ctx, showEmpty: true });
    expect(all.map((g) => [g.label, g.tasks.length])).toEqual([["In progress", 0], ["Todo", 0], ["Planning", 0], ["Done", 1], ["Canceled", 0]]);
  });

  test("a project's own list keeps no empty band for No project or for subjects", () => {
    const report = project(7, "Report");
    const scoped = { ...ctx, projectById: new Map([[7, report]]), showEmpty: true, emptyProjects: [report] };
    expect(groupTasks([], "project", scoped).map((g) => g.label)).toEqual(["Report"]);
    expect(groupTasks([], "subject", { ...scoped, subjects: [{ id: 1, code: "ABC10001_2026_SM2", name: "Abc", current: true }] })).toEqual([]);
    expect(groupTasks([], "project", { ...ctx, showEmpty: true }).map((g) => g.label)).toEqual(["No project"]);
  });

  test("a custom board's tasks share the universal bands by kind", () => {
    const project: DbProject = {
      id: 7, name: "Essay", status: "active", subject_id: null, subject_code: null, brief: null, starts_at: null,
      due_at: null, tags: [], event_id: null, position: 0, source: "manual", created_at: "", updated_at: "",
      columns: [{ id: "drafting", name: "Drafting", kind: "active" }, ...DEFAULT_COLUMNS],
    };
    const groups = groupTasks([task({ project_id: 7, column_id: "drafting" })], "status", { ...ctx, projectById: new Map([[7, project]]) });
    expect(groups.map((g) => g.label)).toEqual(["In progress"]);
  });

  test("subject bands: the caller's subjects in order, then Personal, then No project; no +", () => {
    const subjects = [
      { id: 2, code: "COMP30027_2026_SM2", name: "Machine Learning", current: true },
      { id: 1, code: "MULT20015_2026_SM2", name: "Quantum", current: true },
      { id: 3, code: "OLD10001_2024_SM1", name: "Old", current: false },
    ];
    const filed = (id: number, sid: number | null, code: string | null) =>
      task({ project_id: id, project_name: `P${id}`, project_subject_id: sid, project_subject_code: code });
    const tasks = [task(), filed(1, null, null), filed(2, 1, "MULT20015_2026_SM2"), filed(3, 2, "COMP30027_2026_SM2")];
    const groups = groupTasks(tasks, "subject", { ...ctx, subjects });
    expect(groups.map((g) => g.label)).toEqual(["Machine Learning", "Quantum", "Personal", "No project"]);
    expect(groups.every((g) => g.preset === null)).toBe(true);
    const empty = groupTasks([], "subject", { ...ctx, subjects, showEmpty: true });
    expect(empty.map((g) => g.label)).toEqual(["Machine Learning", "Quantum", "Personal", "No project"]);
  });

  test("tag bands put a task under each of its tags and preset that tag", () => {
    const both = task({ id: 31, tag_ids: [1, 2] });
    const none = task({ id: 32 });
    const groups = groupTasks([both, none], "tag", ctx);
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.id), g.preset])).toEqual([
      ["Exam", [31], { tagIds: [1] }],
      ["Study", [31], { tagIds: [2] }],
      ["No tag", [32], {}],
    ]);
  });

  test("project bands preset the project; No project unfiles", () => {
    const groups = groupTasks([task({ project_id: 4, project_name: "Lab" }), task()], "project", ctx);
    expect(groups.map((g) => [g.label, g.preset])).toEqual([["No project", { projectId: null }], ["Lab", { projectId: 4 }]]);
  });

  test("an empty grouping list is empty, and None is one unlabeled group", () => {
    expect(groupTasks([], "status", ctx)).toEqual([]);
    expect(groupTasks([task(), task()], "none", ctx).map((g) => g.tasks.length)).toEqual([2]);
  });
});

describe("a due bucket's + gives a date inside it", () => {
  test("each bucket's date falls back into that bucket", () => {
    for (const bucket of ["overdue", "today", "week", "later"] as const) {
      const due = bucketDue(bucket, NOW);
      expect(typeof due).toBe("string");
      expect(dueBucket(task({ due_at: due as string }), NOW)).toBe(bucket);
    }
  });

  test("Earlier has none, No date leaves it unset, and This week has none on the week's last day", () => {
    expect(bucketDue("earlier", NOW)).toBeNull();
    expect(bucketDue("none", NOW)).toBeUndefined();
    expect(bucketDue("week", new Date(2026, 9, 18, 12).getTime())).toBeNull();
    const groups = groupTasks([], "due", { ...ctx, showEmpty: true });
    expect(groups.find((g) => g.key === "earlier")?.preset).toBeNull();
    expect(groups.find((g) => g.key === "none")?.preset).toEqual({});
  });
});
