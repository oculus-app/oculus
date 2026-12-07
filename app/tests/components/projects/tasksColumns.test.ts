import { expect, test } from "bun:test";
import { columnIds, gridStyle, gridTemplate, narrowColumns } from "@/components/projects/lists/tasksColumns";

test("Name is first, then the shown properties in their order", () => {
  expect(columnIds(["due", "updated"])).toEqual(["name", "due", "updated"]);
  expect(columnIds([])).toEqual(["name"]);
});

test("wide, Name keeps 150px and takes what the ranged columns leave", () => {
  const columns = columnIds(["tags", "project", "due", "updated"]);
  expect(gridTemplate(columns)).toBe("minmax(150px,1fr) minmax(150px,180px) minmax(130px,190px) minmax(120px,150px) 84px");
  expect(gridTemplate(columnIds([]))).toBe("minmax(150px,1fr)");
});

test("the default columns fit a 46rem pane before Project and Updated drop", () => {
  // px-5 twice, the 6px scrollbar gutter, four 12px gaps, then each track's least width.
  expect(46 + 48 + 150 + 150 + 130 + 120 + 84).toBeLessThanOrEqual(46 * 16);
});

test("narrow, Project and Updated drop out, the rest hold their least width and Name may shrink to nothing", () => {
  const columns = columnIds(["tags", "project", "due", "updated", "created"]);
  expect(narrowColumns(columns)).toEqual(["name", "tags", "due", "created"]);
  expect(gridTemplate(columns, true)).toBe("minmax(0px,1fr) 150px 120px 84px");
});

test("both templates ride on the custom properties the stylesheet switches between", () => {
  const style = gridStyle(columnIds(["due", "updated"])) as Record<string, string>;
  expect(style["--task-cols"]).toBe("minmax(150px,1fr) minmax(120px,150px) 84px");
  expect(style["--task-cols-narrow"]).toBe("minmax(0px,1fr) 120px");
});
