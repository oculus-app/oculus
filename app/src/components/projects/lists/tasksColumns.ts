import type { CSSProperties } from "react";
import type { PropertyId } from "../display/settings";
import type { SortKey } from "../tasks/taskSort";

/** A column of the Tasks table. Name is always first; the rest follow the
 *  Display settings. */
export type ColumnId = "name" | PropertyId;

interface ColumnSpec {
  label: string;
  /** The track: a fixed width, or a range that gives way before Name does. */
  width: { min: number; max: number } | null;
  /** What a click on the header sorts by; `null` is not sortable. */
  sort: SortKey | null;
  /** Dropped from the grid under 46rem of pane. */
  wide?: true;
}

export const COLUMNS: Record<ColumnId, ColumnSpec> = {
  name: { label: "Name", width: null, sort: "title" },
  tags: { label: "Tags", width: { min: 150, max: 180 }, sort: null },
  project: { label: "Project", width: { min: 130, max: 190 }, sort: "project", wide: true },
  subject: { label: "Subject", width: { min: 110, max: 110 }, sort: null },
  due: { label: "Due", width: { min: 120, max: 150 }, sort: "due" },
  updated: { label: "Updated", width: { min: 84, max: 84 }, sort: "updated", wide: true },
  created: { label: "Created", width: { min: 84, max: 84 }, sort: "created" },
};

/** Name's least width while the pane is wide; a narrow one lets it go to nothing
 *  rather than scroll sideways. */
const NAME_MIN = 140;

/** The selection checkbox's track, before Name, in every row and the header. */
export const SELECT_SLOT = 18;

/** Name, then the shown properties in order. */
export function columnIds(properties: readonly PropertyId[]): ColumnId[] {
  return ["name", ...properties];
}

/** The columns a narrow pane keeps. */
export function narrowColumns(columns: readonly ColumnId[]): ColumnId[] {
  return columns.filter((id) => !COLUMNS[id].wide);
}

/** A `gridTemplateColumns`, built at run time because the columns are the
 *  user's choice: the selection slot, then the columns. Wide, a ranged track
 *  grows to its max before Name takes the rest; narrow, it stays at its min. */
export function gridTemplate(columns: readonly ColumnId[], narrow = false): string {
  return [`${SELECT_SLOT}px`, ...(narrow ? narrowColumns(columns) : columns)
    .map((id) => {
      const width = COLUMNS[id].width;
      if (width == null) return `minmax(${narrow ? 0 : NAME_MIN}px,1fr)`;
      // Narrow, every other column holds its least width so Name keeps the rest.
      return narrow || width.min === width.max ? `${width.min}px` : `minmax(${width.min}px,${width.max}px)`;
    })]
    .join(" ");
}

/** Both templates as the custom properties `.task-grid` switches between at
 *  46rem of pane (`app/src/styles/projects.css`), for `GridTable`'s `colsStyle`. */
export function gridStyle(columns: readonly ColumnId[]): CSSProperties {
  return {
    "--task-cols": gridTemplate(columns),
    "--task-cols-narrow": gridTemplate(columns, true),
  } as CSSProperties;
}
