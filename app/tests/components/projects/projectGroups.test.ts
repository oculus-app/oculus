import { expect, test } from "bun:test";
import { DEFAULT_COLUMNS, type DbProject } from "@/lib/planning/projects";
import { groupProjects, projectStatus } from "@/components/projects/lists/projectGroups";
import { projectTableData, type ProjectBranch } from "@/components/projects/lists/projectTableData";
import { readProjectsDisplay, DEFAULT_PROJECTS_DISPLAY } from "@/components/projects/lists/projectsDisplay";
import { task } from "./fixtures";

const base: DbProject = {id: 1, subject_id: 1, subject_code: "COMP30027_2026_SM2", name: "P", brief: null,
  status: "active", starts_at: null, due_at: null, columns: [...DEFAULT_COLUMNS],
  tags: [], event_id: null, position: 0, source: "manual", created_at: "", updated_at: ""};
const project = (over: Partial<DbProject>): DbProject => ({...base, ...over});
const branch = (p: DbProject, done = 0, total = 0): ProjectBranch =>
  ({project: p, nodes: [], progress: {done, total, pct: total ? Math.round(done / total * 100) : 0}});

test("status is Archived for an archived project, Complete when every task is done, else Active", () => {
  expect(projectStatus(branch(project({status: "archived"}), 2, 2))).toBe("archived");
  expect(projectStatus(branch(project({}), 3, 3))).toBe("complete");
  expect(projectStatus(branch(project({}), 2, 3))).toBe("active");
  expect(projectStatus(branch(project({}), 0, 0))).toBe("active");
});

test("progress counts every task and subtask, done or not, rounded to a whole percent", () => {
  const p = project({id: 7});
  const parent = task({id: 900, project_id: 7, column_id: "done", done_at: "2026-12-01 00:00:00"});
  const kids = [1, 2].map(i => task({id: 900 + i, project_id: 7, parent_id: 900}));
  const done = task({id: 910, project_id: 7, column_id: "done", done_at: "2026-12-01 00:00:00"});
  const other = task({id: 920, project_id: 8});
  const [b] = projectTableData([p], [parent, ...kids, done, other], "", {key: "due", dir: "asc"}, () => undefined);
  expect(b.progress).toEqual({done: 2, total: 4, pct: 50});
  const [third] = projectTableData([p], [parent, ...kids], "", {key: "due", dir: "asc"}, () => undefined);
  expect(third.progress).toEqual({done: 1, total: 3, pct: 33});
});

const subjects = [
  {id: 3, code: "MULT20015_2026_SM2", name: "Quantum Computing"},
  {id: 1, code: "COMP30027_2026_SM2", name: "Machine Learning"},
];
const ml = branch(project({id: 10, subject_id: 1}));
const qc = branch(project({id: 11, subject_id: 3, subject_code: "MULT20015_2026_SM2"}));
const qc2 = branch(project({id: 12, subject_id: 3, subject_code: "MULT20015_2026_SM2"}), 1, 1);
const unknown = branch(project({id: 13, subject_id: 9, subject_code: "ABCD10001_2026_SM2"}));
const personal = branch(project({id: 14, subject_id: null, subject_code: null}));
const archived = branch(project({id: 15, status: "archived"}));
const list = [archived, personal, ml, qc, unknown, qc2];

test("subject bands follow the subjects' order, unknown subjects after, Personal then Archived last", () => {
  const groups = groupProjects(list, "subject", subjects);
  expect(groups.map(g => g.key)).toEqual(["subject:3", "subject:1", "subject:9", "personal", "archived"]);
  expect(groups[0].label).toBe("Quantum Computing");
  expect(groups[0].mark).toEqual({kind: "subject", code: "MULT20015_2026_SM2"});
  expect(groups[0].branches.map(b => b.project.id)).toEqual([11, 12]);
  expect(groups[2].label).toBe("ABCD10001_2026_SM2");
  expect(groups.at(-1)!.branches.map(b => b.project.id)).toEqual([15]);
});

test("status bands are Active, Complete, then Archived", () => {
  expect(groupProjects(list, "status", subjects).map(g => g.label)).toEqual(["Active", "Complete", "Archived"]);
});

test("due-month bands run in date order, No due date then Archived last", () => {
  const now = new Date(2026, 11, 5);
  const dec = branch(project({id: 20, due_at: "2026-12-20 12:00:00"}));
  const jan = branch(project({id: 21, due_at: "2027-01-10 12:00:00"}));
  const groups = groupProjects([jan, personal, dec, archived], "due", subjects, now);
  expect(groups.map(g => g.key)).toEqual(["month:2026-12", "month:2027-01", "nodate", "archived"]);
  expect(groups[1].label).toContain("2027");
  expect(groups[0].label).not.toContain("2026");
});

test("None is one unbanded group keeping the sort, with Archived still a band at the end", () => {
  const groups = groupProjects(list, "none", subjects);
  expect(groups.map(g => [g.key, g.band])).toEqual([["all", false], ["archived", true]]);
  expect(groups[0].branches.map(b => b.project.id)).toEqual([14, 10, 11, 13, 12]);
});

test("the stored display reads field by field and defaults to grouping by subject", () => {
  expect(readProjectsDisplay(null)).toEqual(DEFAULT_PROJECTS_DISPLAY);
  expect(DEFAULT_PROJECTS_DISPLAY.group).toBe("subject");
  expect(readProjectsDisplay('{"group":"status","sort":{"key":"project","dir":"desc"}}'))
    .toEqual({group: "status", sort: {key: "due", dir: "desc"}});
  expect(readProjectsDisplay("not json")).toEqual(DEFAULT_PROJECTS_DISPLAY);
});
