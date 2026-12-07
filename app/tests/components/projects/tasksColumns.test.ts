import { expect, test } from "bun:test";
import { COLUMNS, columnIds, gridStyle, gridTemplate, narrowColumns } from "@/components/projects/lists/tasksColumns";

test("Name is first, then the shown properties in their order", () => {
  expect(columnIds(["due", "updated"])).toEqual(["name", "due", "updated"]);
  expect(columnIds([])).toEqual(["name"]);
});

test("wide, the selection slot leads, a ranged column is its share of the row, and Name keeps 96px and takes the rest", () => {
  const columns = columnIds(["tags", "project", "due", "updated"]);
  expect(gridTemplate(columns)).toBe("18px minmax(96px,1fr) clamp(150px,16%,180px) clamp(130px,16%,190px) 164px 84px");
  expect(gridTemplate(columnIds([]))).toBe("18px minmax(96px,1fr)");
});

test("the default columns fit a 46rem pane before Project and Updated drop", () => {
  // pl-2 and pr-5, the 6px scrollbar gutter, five 12px gaps, the 18px slot, then each track's least width.
  expect(8 + 20 + 6 + 60 + 18 + 96 + 150 + 130 + 164 + 84).toBeLessThanOrEqual(46 * 16);
});

test("wide, Due fits its longest ordinary label with the time", () => {
  // "Wed 30 Sep, 12:00 pm" is 134px of 12.5px Inter; the icon and gap 20px,
  // the button's padding 12px, of which 6px hangs into the column gap.
  expect(COLUMNS.due.width?.min).toBeGreaterThanOrEqual(134 + 20 + 12 - 6);
});

test("narrow, Project and Updated drop out, the rest hold their least width and Name may shrink to nothing", () => {
  const columns = columnIds(["tags", "project", "due", "updated", "created"]);
  expect(narrowColumns(columns)).toEqual(["name", "tags", "due", "created"]);
  expect(gridTemplate(columns, true)).toBe("18px minmax(0px,1fr) 150px 120px 84px");
});

test("both templates ride on the custom properties the stylesheet switches between", () => {
  const style = gridStyle(columnIds(["due", "updated"])) as Record<string, string>;
  expect(style["--task-cols"]).toBe("18px minmax(96px,1fr) 164px 84px");
  expect(style["--task-cols-narrow"]).toBe("18px minmax(0px,1fr) 120px");
});
