import { describe, expect, test } from "bun:test";
import { searchUpHref } from "@/lib/search/searchTab";
import {
  hasDueHeaders,
  matchTypes,
  SEARCH_TYPES,
  searchTypeOf,
  TYPE_GROUPS,
  typeCrumb,
  typeHref,
  typePlaceholder,
} from "@/lib/search/typeList";

describe("the Types list", () => {
  test("is exactly nine types in two groups, in the designed order", () => {
    expect(SEARCH_TYPES.map((t) => t.kind.label)).toEqual([
      "Assignment", "Announcement", "Quiz", "Page", "Note", "Upload", "Whiteboard", "Notebook", "Task",
    ]);
    expect(TYPE_GROUPS.map((g) => g.id)).toEqual(["courses", "yours"]);
    expect(SEARCH_TYPES.filter((t) => t.group === "courses")).toHaveLength(4);
  });

  test("every file type names its category; Task has none", () => {
    for (const t of SEARCH_TYPES) expect(t.kind.category !== undefined).toBe(t.id !== "task");
  });

  test("routes round-trip", () => {
    for (const t of SEARCH_TYPES) expect(searchTypeOf(typeHref(t.id))).toBe(t.id);
    expect(searchTypeOf("/search/types")).toBeNull();
    expect(searchTypeOf("/search/types/nope")).toBeNull();
    expect(searchTypeOf("/search/goto/task")).toBeNull();
  });

  test("Esc goes up one level at a time", () => {
    expect(searchUpHref("/search/types/assignment")).toBe("/search/types");
    expect(searchUpHref("/search/types")).toBe("/search");
    expect(searchUpHref("/search/goto")).toBe("/search");
    expect(searchUpHref("/search")).toBeNull();
    expect(searchUpHref("/search/types/task?x=1")).toBe("/search/types");
  });

  test("a typed word narrows by name and by what a type holds", () => {
    expect(matchTypes("").length).toBe(9);
    expect(matchTypes("assign").map((t) => t.id)).toEqual(["assignment"]);
    expect(matchTypes("canvas").map((t) => t.id)).toEqual(["assignment", "announcement", "quiz", "page"]);
    expect(matchTypes("projects").map((t) => t.id)).toEqual(["task"]);
    expect(matchTypes("zzz")).toEqual([]);
  });

  test("labels and placeholders", () => {
    const task = SEARCH_TYPES.find((t) => t.id === "task")!;
    const quiz = SEARCH_TYPES.find((t) => t.id === "quiz")!;
    expect(typeCrumb(task)).toBe("Task");
    expect(typeCrumb(quiz)).toBe("Quizzes");
    expect(typePlaceholder(quiz)).toBe("Search quizzes…");
  });

  test("only assignments and quizzes carry due headers", () => {
    expect(SEARCH_TYPES.filter((t) => hasDueHeaders(t.id)).map((t) => t.id)).toEqual(["assignment", "quiz"]);
  });
});
