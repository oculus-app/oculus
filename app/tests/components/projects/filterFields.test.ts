import { describe, expect, test } from "bun:test";
import { pickerRows } from "@/components/ui/picker/usePickerList";
import { addValue, chipOp, dueText, nextOp, parseValueKey, valuesText } from "@/components/projects/tasks/filterFields";
import { applyTypedValue, fieldListItems, type FilterScope } from "@/components/projects/tasks/filterItems";
import {
  DEFAULT_FILTER,
  appliedFields,
  clearField,
  filteredColumns,
  matchesFilter,
  matchesTags,
  pickProject,
  pickTag,
  type TaskFilter,
} from "@/components/projects/tasks/filterRules";
import { UNIVERSAL_COLUMNS } from "@/components/projects/tasks/universalTasks";
import { subjectOfParam, withSubjectParam } from "@/components/projects/tasks/useTaskFilterState";
import { DEFAULT_COLUMNS, type DbProject } from "@/lib/planning/projects";
import { task } from "./fixtures";

const NOW = Date.now();
const project = (id: number, name: string, status = "active"): DbProject => ({
  id, name, subject_id: null, subject_code: null, status,
  columns: [...DEFAULT_COLUMNS], tags: [], brief: null, starts_at: null, due_at: null,
  event_id: null, position: id, source: "manual", created_at: "", updated_at: "",
});
const projects = new Map([[1, project(1, "Report")], [2, project(2, "Essay")], [3, project(3, "Old", "archived")]]);
const hit = (filter: TaskFilter, overrides: Parameters<typeof task>[0]) => matchesFilter(task(overrides), filter, projects, NOW);

describe("filter operators", () => {
  test("status is, is any of, is not", () => {
    const is = { ...DEFAULT_FILTER, status: ["todo", "doing"] };
    expect(hit(is, { column_id: "todo" })).toBe(true);
    expect(hit(is, { column_id: "done", done_at: "2026-01-01 00:00:00" })).toBe(false);
    const not = { ...is, statusNot: true };
    expect(hit(not, { column_id: "todo" })).toBe(false);
    expect(hit(not, { column_id: "backlog" })).toBe(true);
    expect(filteredColumns(not).map((c) => c.id)).toEqual(["backlog", "done", "canceled"]);
  });

  test("project is any of, is not, and No project is a value", () => {
    const is = { ...DEFAULT_FILTER, projects: [1, "unfiled" as const] };
    expect(hit(is, { project_id: 1 })).toBe(true);
    expect(hit(is, { project_id: null })).toBe(true);
    expect(hit(is, { project_id: 2 })).toBe(false);
    const not = { ...is, projectNot: true };
    expect(hit(not, { project_id: 2 })).toBe(true);
    expect(hit(not, { project_id: null })).toBe(false);
  });

  test("tags include any of, all of, none of", () => {
    const held = (ids: number[]) => (id: number) => ids.includes(id);
    expect(matchesTags(held([1]), [1, 2], "any")).toBe(true);
    expect(matchesTags(held([1]), [1, 2], "all")).toBe(false);
    expect(matchesTags(held([1, 2, 3]), [1, 2], "all")).toBe(true);
    expect(matchesTags(held([3]), [1, 2], "none")).toBe(true);
    expect(matchesTags(held([2]), [1, 2], "none")).toBe(false);
    expect(matchesTags(held([]), [], "all")).toBe(true);
    expect(hit({ ...DEFAULT_FILTER, tags: [1, 2], tagMode: "all" }, { tag_ids: [1, 2] })).toBe(true);
    expect(hit({ ...DEFAULT_FILTER, tags: [1], tagMode: "none" }, { tag_ids: [1] })).toBe(false);
  });

  test("picking an archived project shows archived projects' tasks; the last one out resets its operator", () => {
    const picked = pickProject(DEFAULT_FILTER, 3, true, new Set([3]));
    expect(picked.showArchived).toBe(true);
    expect(hit(picked, { project_id: 3 })).toBe(true);
    const negated = { ...picked, projectNot: true };
    expect(pickProject(negated, 3, false).projectNot).toBe(false);
    expect(pickTag({ ...DEFAULT_FILTER, tags: [4], tagMode: "none" }, 4, false).tagMode).toBe("any");
  });

  test("each field is one chip, and clearing one leaves the rest", () => {
    const f: TaskFilter = { ...DEFAULT_FILTER, status: ["todo"], statusNot: true, tags: [1], subject: "personal", due: "custom", showArchived: true };
    expect(appliedFields(f)).toEqual(["status", "tags", "subject", "due", "archived"]);
    const cleared = clearField(f, "status");
    expect(cleared.status).toEqual([]);
    expect(cleared.statusNot).toBe(false);
    expect(appliedFields(cleared)).toEqual(["tags", "subject", "due", "archived"]);
    expect(clearField(f, "due").dueRange).toEqual({ from: null, to: null });
  });
});

describe("a chip's sentence", () => {
  test("one value reads is, several is any of, negated is not / is none of", () => {
    expect(chipOp({ ...DEFAULT_FILTER, status: ["todo"] }, "status")).toBe("is");
    expect(chipOp({ ...DEFAULT_FILTER, status: ["todo", "doing"] }, "status")).toBe("is any of");
    expect(chipOp({ ...DEFAULT_FILTER, status: ["todo"], statusNot: true }, "status")).toBe("is not");
    expect(chipOp({ ...DEFAULT_FILTER, projects: [1, 2], projectNot: true }, "project")).toBe("is none of");
    expect(chipOp({ ...DEFAULT_FILTER, subject: "personal" }, "subject")).toBe("is");
    expect(chipOp({ ...DEFAULT_FILTER, showArchived: true }, "archived")).toBe("are");
  });

  test("tags include any of, all of, none of; one tag includes or excludes", () => {
    const two = { ...DEFAULT_FILTER, tags: [1, 2] };
    expect(chipOp(two, "tags")).toBe("include any of");
    expect(chipOp({ ...two, tagMode: "all" }, "tags")).toBe("include all of");
    expect(chipOp({ ...two, tagMode: "none" }, "tags")).toBe("include none of");
    expect(chipOp({ ...DEFAULT_FILTER, tags: [1] }, "tags")).toBe("include");
    expect(chipOp({ ...DEFAULT_FILTER, tags: [1], tagMode: "none" }, "tags")).toBe("exclude");
  });

  test("due reads its preset, or the range's days and how they bound it", () => {
    const day = (d: number) => new Date(2026, 11, d).getTime();
    expect(chipOp({ ...DEFAULT_FILTER, due: "week" }, "due")).toBe("is");
    expect(dueText({ ...DEFAULT_FILTER, due: "week" })).toBe("This week");
    const between = { ...DEFAULT_FILTER, due: "custom" as const, dueRange: { from: day(7), to: day(11) } };
    expect(chipOp(between, "due")).toBe("is between");
    expect(dueText(between)).toContain("–");
    expect(chipOp({ ...between, dueRange: { from: day(7), to: null } }, "due")).toBe("is on or after");
    expect(chipOp({ ...between, dueRange: { from: null, to: day(7) } }, "due")).toBe("is on or before");
    expect(chipOp({ ...between, dueRange: { from: day(7), to: day(7) } }, "due")).toBe("is");
    expect(dueText({ ...DEFAULT_FILTER, due: "custom" })).toBe("Custom range");
  });

  test("values past two collapse to a count", () => {
    expect(valuesText("tags", ["Exam"])).toBe("Exam");
    expect(valuesText("tags", ["Exam", "Study"])).toBe("Exam, Study");
    expect(valuesText("tags", ["Exam", "Study", "Admin"])).toBe("3 tags");
    expect(valuesText("status", ["Todo", "Done", "Planning"])).toBe("3 statuses");
    expect(valuesText("project", ["A", "B", "C", "D"])).toBe("4 projects");
  });

  test("an operator click cycles only where the rules can; others are text", () => {
    expect(nextOp({ ...DEFAULT_FILTER, status: ["todo"] }, "status")?.statusNot).toBe(true);
    expect(nextOp({ ...DEFAULT_FILTER, projects: [1] }, "project")?.projectNot).toBe(true);
    const two = { ...DEFAULT_FILTER, tags: [1, 2] };
    expect(nextOp(two, "tags")?.tagMode).toBe("all");
    expect(nextOp({ ...two, tagMode: "all" }, "tags")?.tagMode).toBe("none");
    expect(nextOp({ ...two, tagMode: "none" }, "tags")?.tagMode).toBe("any");
    expect(nextOp({ ...DEFAULT_FILTER, tags: [1] }, "tags")?.tagMode).toBe("none");
    expect(nextOp({ ...DEFAULT_FILTER, tags: [1], tagMode: "all" }, "tags")?.tagMode).toBe("none");
    for (const field of ["subject", "due", "archived"] as const) expect(nextOp(DEFAULT_FILTER, field)).toBeNull();
  });
});

describe("the field list", () => {
  const scope: FilterScope = {
    fields: ["status", "tags", "project", "subject", "due", "archived"],
    columns: UNIVERSAL_COLUMNS,
    tags: [{ id: 7, name: "Exam", color: "red", position: 0 }],
    projects: [...projects.values()],
    subjects: [{ id: 5, code: "MULT20015_2026_SM2", name: "Multivariable Calculus", is_current: 1 }],
  };
  const ids = (query: string) =>
    pickerRows({ items: fieldListItems(scope, DEFAULT_FILTER), query }).flatMap((r) => (r.kind === "item" ? [r.item.id] : []));

  test("lists only the fields until something is typed", () => {
    expect(ids("")).toEqual(["status", "tags", "project", "subject", "due", "archived"]);
  });

  test("typing finds values across fields, a field first where it matches too", () => {
    expect(ids("todo")).toEqual(["status:todo"]);
    expect(ids("exam")).toEqual(["tags:7"]);
    expect(ids("essay")).toEqual(["project:2"]);
    expect(ids("calculus")).toContain("subject:MULT20015_2026_SM2");
    expect(ids("st")[0]).toBe("status");
    expect(ids("custom")).toEqual([]);
  });

  test("picking a typed value applies it in one step", () => {
    const pick = (key: string, filter = DEFAULT_FILTER) => {
      const { field, id } = parseValueKey(key)!;
      return applyTypedValue(filter, field, id, scope);
    };
    expect(pick("status:todo").status).toEqual(["todo"]);
    expect(pick("tags:7").tags).toEqual([7]);
    expect(pick("project:none").projects).toEqual(["unfiled"]);
    const archived = pick("project:3");
    expect(archived.projects).toEqual([3]);
    expect(archived.showArchived).toBe(true);
    expect(pick("subject:MULT20015_2026_SM2").subject).toBe("MULT20015_2026_SM2");
    expect(pick("due:overdue").due).toBe("overdue");
    expect(pick("archived:shown").showArchived).toBe(true);
    // A value already applied leaves the filter as it was.
    const once = pick("status:todo");
    expect(addValue(once, "status", "todo")).toBe(once);
  });
});

describe("the subject in the URL", () => {
  const subjects = [{ id: 5, code: "MULT20015" }, { id: 6, code: "COMP30027" }];

  test("round-trips a subject, Personal and Any", () => {
    for (const subject of ["MULT20015", "personal", "any"]) {
      const params = withSubjectParam(new URLSearchParams("view=agent&subject=6"), subject, subjects);
      expect(params.get("view")).toBe("agent");
      expect(subjectOfParam(params.get("subject"), subjects)).toBe(subject);
    }
    expect(withSubjectParam(new URLSearchParams(), "MULT20015", subjects).toString()).toBe("subject=5");
  });

  test("a subject page's link lands filtered, and an unknown id names no subject's work", () => {
    expect(subjectOfParam("6", subjects)).toBe("COMP30027");
    expect(subjectOfParam("99", subjects)).toBe("Unknown subject");
    expect(subjectOfParam("junk", subjects)).toBe("any");
  });
});
