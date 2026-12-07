import { describe, expect, test } from "bun:test";
import {
  buildDockContext,
  dockPageSubjectId,
  dockPillLabel,
  dockPlaceholder,
  dockSeesLine,
  filterChipTexts,
  type DockFilterContext,
  type DockPage,
} from "@/lib/planning/dockContext";
import { DEFAULT_FILTER, type TaskFilter } from "@/components/projects/tasks/filterRules";
import { UNIVERSAL_COLUMNS } from "@/components/projects/tasks/universalTasks";
import { weekdayDate } from "@/components/ui/picker/datePicks";

const TAGS = [
  { id: 1, name: "Assignment" },
  { id: 2, name: "Exam" },
  { id: 3, name: "Study" },
];

const PROJECTS = [
  { id: 1, name: "Assignment 2 — catch-up" },
  { id: 3, name: "Project 1: kNN classifier" },
];

const ALL_FIELDS = ["status", "tags", "project", "subject", "due", "archived"] as const;

function filterCtx(patch: Partial<TaskFilter>, fields: readonly ("status" | "tags" | "project" | "subject" | "due" | "archived")[] = ALL_FIELDS): DockFilterContext {
  return {
    filter: { ...DEFAULT_FILTER, ...patch },
    fields,
    columns: UNIVERSAL_COLUMNS,
    tags: TAGS,
    projects: PROJECTS,
  };
}

describe("filterChipTexts", () => {
  test("uses the exact chip wording from filterFields across every field", () => {
    expect(
      filterChipTexts(
        filterCtx({
          status: ["todo"],
          tags: [1],
          projects: [3],
          subject: "COMP30027_2026_SM2",
          due: "week",
          showArchived: true,
        }),
      ),
    ).toEqual([
      "Status is Todo",
      "Tags include Assignment",
      "Project is Project 1: kNN classifier",
      "Subject is COMP30027",
      "Due is This week",
      "Archived projects are shown",
    ]);
  });

  test("handles negated operators, multi-selects without collapsing past two, unfiled and personal", () => {
    expect(
      filterChipTexts(
        filterCtx({
          status: ["backlog", "todo", "doing"],
          statusNot: true,
          tags: [1, 2, 3],
          tagMode: "all",
          projects: ["unfiled", 1],
          projectNot: true,
          subject: "personal",
          due: "overdue",
        }),
      ),
    ).toEqual([
      "Status is none of Planning, Todo, In progress",
      "Tags include all of Assignment, Exam, Study",
      "Project is none of No project, Assignment 2 — catch-up",
      "Subject is Personal",
      "Due is Overdue",
    ]);
  });

  test("handles single-tag exclude, custom due ranges and drops an empty custom due or unknown subject", () => {
    const dec9 = new Date(2026, 11, 9).getTime();
    const dec13 = new Date(2026, 11, 13).getTime();
    const d9 = weekdayDate(new Date(dec9));
    const d13 = weekdayDate(new Date(dec13));
    expect(
      filterChipTexts(
        filterCtx({
          tags: [2],
          tagMode: "none",
          due: "custom",
          dueRange: { from: dec9, to: dec13 },
        }),
      ),
    ).toEqual([
      "Tags exclude Exam",
      `Due is between ${d9} – ${d13}`,
    ]);
    expect(filterChipTexts(filterCtx({ due: "custom", dueRange: { from: dec9, to: null } }))).toEqual([
      `Due is on or after ${d9}`,
    ]);
    expect(filterChipTexts(filterCtx({ due: "custom", dueRange: { from: null, to: dec13 } }))).toEqual([
      `Due is on or before ${d13}`,
    ]);
    expect(filterChipTexts(filterCtx({ due: "custom", dueRange: { from: null, to: null }, subject: "Unknown subject" }))).toEqual([]);
  });

  test("omits fields outside the page's scope and resolves custom board columns", () => {
    const customCols = [
      { id: "draft", name: "Drafting" },
      { id: "ship", name: "Submitted" },
    ];
    expect(
      filterChipTexts({
        filter: { ...DEFAULT_FILTER, status: ["draft"], subject: "personal", projects: [1] },
        fields: ["status", "tags", "due"],
        columns: customCols,
        tags: TAGS,
        projects: PROJECTS,
      }),
    ).toEqual(["Status is Drafting"]);
  });
});

describe("buildDockContext", () => {
  test("returns null when neither a page nor a selection is present", () => {
    expect(buildDockContext(null, [])).toBeNull();
  });

  test("builds All tasks with scope, filters, search and deduplicated selected ids with titles", () => {
    const page: DockPage = {
      kind: "tasks",
      tag: null,
      subjectScope: "COMP30027_2026_SM2",
      filters: filterCtx({ status: ["todo"], subject: "COMP30027_2026_SM2", due: "week" }),
      query: "  kNN  ",
    };
    const text = buildDockContext(page, [
      { id: 12, title: "Implement kNN with cosine distance" },
      { id: 16, title: "Questions 5–8" },
      // Duplicate id (e.g. a task shown under two tag bands) is included once.
      { id: 12, title: "Implement kNN with cosine distance" },
      { id: 13, title: "Write the 1-page report" },
    ]);
    expect(text).toBe(
      [
        "Sent from the Tasks dock.",
        "Page: All tasks",
        "Filters: Status is Todo; Subject is COMP30027; Due is This week",
        'Search: "kNN"',
        "Selected tasks (3):",
        "- #12 Implement kNN with cosine distance",
        "- #16 Questions 5–8",
        "- #13 Write the 1-page report",
      ].join("\n"),
    );
  });

  test("builds a tag page with ?subject scope when filters are omitted", () => {
    const page: DockPage = {
      kind: "tasks",
      tag: { id: 1, name: "Assignment" },
      subjectScope: "MULT20015_2026_SM2",
    };
    expect(buildDockContext(page)).toBe(
      [
        "Sent from the Tasks dock.",
        'Page: Tag "Assignment" (id 1)',
        "Scope: Subject is MULT20015",
      ].join("\n"),
    );
  });

  test("builds Projects index, a project page (Overview and Tasks tabs), and a task page (filed, subtask, unfiled)", () => {
    expect(buildDockContext({ kind: "projects", query: "classifier" })).toBe(
      ["Sent from the Tasks dock.", "Page: Projects", 'Search: "classifier"'].join("\n"),
    );

    expect(
      buildDockContext({
        kind: "project",
        project: { id: 3, name: "Project 1: kNN classifier", subjectCode: "COMP30027_2026_SM2" },
        tab: "overview",
      }),
    ).toBe(
      [
        "Sent from the Tasks dock.",
        'Page: Project "Project 1: kNN classifier" (id 3, COMP30027) — Overview',
      ].join("\n"),
    );

    expect(
      buildDockContext(
        {
          kind: "project",
          project: { id: 3, name: "Project 1: kNN classifier", subjectCode: null },
          tab: "tasks",
          filters: filterCtx({ status: ["todo"] }, ["status", "tags", "due"]),
        },
        [{ id: 13, title: "Write the 1-page report" }],
      ),
    ).toBe(
      [
        "Sent from the Tasks dock.",
        'Page: Project "Project 1: kNN classifier" (id 3) — Tasks',
        "Filters: Status is Todo",
        "Selected tasks (1):",
        "- #13 Write the 1-page report",
      ].join("\n"),
    );

    expect(
      buildDockContext({
        kind: "task",
        task: { id: 15, title: "Q1(g): build W" },
        project: { id: 1, name: "Assignment 2 — catch-up", subjectCode: "MULT20015_2026_SM2" },
        parent: { id: 10, title: "Q1 — Qubitization" },
      }),
    ).toBe(
      [
        "Sent from the Tasks dock.",
        'Page: Task #15 "Q1(g): build W" in project "Assignment 2 — catch-up" (id 1, MULT20015) (subtask of #10 "Q1 — Qubitization")',
      ].join("\n"),
    );

    expect(
      buildDockContext({
        kind: "task",
        task: { id: 20, title: "Email the subject coordinator" },
        project: null,
      }),
    ).toBe(
      [
        "Sent from the Tasks dock.",
        'Page: Task #20 "Email the subject coordinator" (unfiled)',
      ].join("\n"),
    );
  });
});

describe("dockSeesLine, dockPillLabel, dockPlaceholder and dockPageSubjectId", () => {
  test("reads the same state for the header's second line", () => {
    expect(dockSeesLine(null, 0)).toBeNull();
    expect(dockSeesLine({ kind: "tasks", tag: null }, 0)).toEqual({
      text: "Sees All tasks",
      title: "Sees All tasks",
    });
    expect(dockSeesLine({ kind: "tasks", tag: null }, 3)).toEqual({
      text: "Sees All tasks · 3 selected",
      title: "Sees All tasks · 3 selected",
    });
    expect(
      dockSeesLine(
        {
          kind: "tasks",
          tag: null,
          subjectScope: "COMP30027_2026_SM2",
          filters: filterCtx({ subject: "COMP30027_2026_SM2", status: ["todo"] }),
        },
        0,
      ),
    ).toEqual({
      text: "Sees All tasks · COMP30027 · filtered",
      title: "Sees All tasks · Status is Todo · Subject is COMP30027",
    });
    expect(dockSeesLine({ kind: "tasks", tag: { id: 1, name: "Assignment" } }, 2)).toEqual({
      text: "Sees Assignment · 2 selected",
      title: "Sees Assignment · 2 selected",
    });
    expect(
      dockSeesLine({ kind: "project", project: { id: 3, name: "Project 1: kNN classifier" } }, 0),
    ).toEqual({
      text: "Sees Project 1: kNN classifier",
      title: "Sees Project 1: kNN classifier",
    });
    expect(
      dockSeesLine({ kind: "task", task: { id: 13, title: "Write the 1-page report" } }, 0),
    ).toEqual({
      text: "Sees Write the 1-page report",
      title: "Sees Write the 1-page report",
    });
  });

  test("pill wording and composer placeholder follow the selection and page", () => {
    expect(dockPillLabel(0)).toBe("Ask about your tasks");
    expect(dockPillLabel(1)).toBe("Ask about 1 task");
    expect(dockPillLabel(3)).toBe("Ask about 3 tasks");

    expect(dockPlaceholder({ kind: "tasks" }, 0, false)).toBe("Ask about your tasks");
    expect(dockPlaceholder({ kind: "tasks" }, 0, true)).toBe("Reply…");
    expect(dockPlaceholder({ kind: "tasks" }, 1, false)).toBe("Ask about the selected task");
    expect(dockPlaceholder({ kind: "tasks" }, 3, true)).toBe("Ask about the 3 selected tasks");
    expect(dockPlaceholder({ kind: "task", task: { id: 1, title: "X" } }, 0, false)).toBe("Ask about this task");
    expect(dockPlaceholder({ kind: "project", project: { id: 1, name: "P" } }, 0, false)).toBe("Ask about this project");
    expect(dockPlaceholder({ kind: "projects" }, 0, false)).toBe("Ask about your projects");
  });

  test("resolves the page's subject id for filing new threads", () => {
    expect(dockPageSubjectId(null)).toBeNull();
    expect(dockPageSubjectId({ kind: "tasks", subjectId: 4 })).toBe(4);
    expect(dockPageSubjectId({ kind: "project", project: { id: 1, name: "P", subjectId: 7 } })).toBe(7);
    expect(dockPageSubjectId({ kind: "task", task: { id: 2, title: "T" }, project: { id: 1, name: "P", subjectId: 9 } })).toBe(9);
    expect(dockPageSubjectId({ kind: "task", task: { id: 2, title: "T" }, project: null })).toBeNull();
  });
});
