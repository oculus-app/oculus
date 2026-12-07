import type { CSSProperties } from "react";
import type { PropertyId } from "../display/settings";
import type { SortKey } from "../tasks/taskSort";

/**
 * The Projects list's columns. A project's task rows (`TaskRow`) share the
 * grid: their Name cell spans Name, Status and Progress, so Due, Tags and
 * Updated line up under the project's.
 */
export const PROJECT_COLUMNS = [
  { id: "name", label: "Name", width: null, sort: "title" },
  { id: "status", label: "Status", width: 110, sort: null },
  { id: "progress", label: "Progress", width: 120, sort: null },
  { id: "due", label: "Due", width: 160, sort: "due" },
  { id: "tags", label: "Tags", width: 170, sort: null },
  { id: "updated", label: "Updated", width: 100, sort: "updated" },
] as const satisfies ReadonlyArray<{ id: string; label: string; width: number | null; sort: SortKey | null }>;

/** The task rows' property cells, after their wide Name cell. */
export const TASK_PROPERTIES: PropertyId[] = ["due", "tags", "updated"];

/** Name's least width before the table scrolls sideways; matches the Tasks table. */
const NAME_MIN = 240;
const GAP = 12;
/** `px-5` on each side, plus the 6px scrollbar the header stands in for. */
const CHROME = 46;

const fixed = PROJECT_COLUMNS.filter(c => c.width != null).map(c => `${c.width}px`);
const spanned = PROJECT_COLUMNS.filter(c => c.id === "status" || c.id === "progress")
  .reduce((n, c) => n + (c.width ?? 0) + GAP, 0);

export const PROJECT_COLS = "grid items-center gap-3 px-5";
export const PROJECT_COLS_STYLE: CSSProperties = { gridTemplateColumns: [`minmax(${NAME_MIN}px,1fr)`, ...fixed].join(" ") };
export const TASK_COLS_STYLE: CSSProperties = {
  gridTemplateColumns: [`minmax(${NAME_MIN + spanned}px,1fr)`, ...fixed.slice(2)].join(" "),
};
export const PROJECT_TABLE_MIN_WIDTH = CHROME + NAME_MIN + PROJECT_COLUMNS.reduce((n, c) => n + (c.width ?? 0), 0)
  + GAP * (PROJECT_COLUMNS.length - 1);
