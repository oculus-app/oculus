import { weekdayDate } from "@/components/ui/picker/datePicks";
import type { ProjectColumn } from "@/lib/planning/projects";
import { normaliseRange, pickProject, toggleStatusFilter, type DueFilter, type FilterField, type TagMode, type TaskFilter } from "./filterRules";
import { pickSubjectFilter } from "./filterCounts";

/**
 * Filter's fields as words: each field's name, a chip's operator and value
 * text, which operators a click cycles through, and what picking one value
 * does. `filterItems.tsx` adds the glyphs; this stays plain for its tests.
 */

export const FIELD_LABELS: Record<FilterField, string> = {
  status: "Status",
  tags: "Tags",
  project: "Project",
  subject: "Subject",
  due: "Due",
  archived: "Archived projects",
};

/** How a chip names more than two of its values: "3 tags". */
const PLURALS: Partial<Record<FilterField, string>> = { status: "statuses", tags: "tags", project: "projects" };

export const DUE_LABELS: Record<Exclude<DueFilter, "any">, string> = {
  overdue: "Overdue",
  today: "Today",
  week: "This week",
  undated: "Undated",
  custom: "Custom range…",
};

/** A chip's middle word: "is" for one value, "is any of" for several, tags'
 *  "include any of", a custom due range's "is between". */
export function chipOp(filter: TaskFilter, field: FilterField): string {
  switch (field) {
    case "status":
    case "project": {
      const many = (field === "status" ? filter.status : filter.projects).length > 1;
      const not = field === "status" ? filter.statusNot : filter.projectNot;
      return many ? (not ? "is none of" : "is any of") : (not ? "is not" : "is");
    }
    case "tags":
      if (filter.tags.length === 1) return filter.tagMode === "none" ? "exclude" : "include";
      return `include ${filter.tagMode} of`;
    case "due": {
      if (filter.due !== "custom") return "is";
      const { from, to } = normaliseRange(filter.dueRange);
      if (from != null && to != null && from !== to) return "is between";
      return from != null && to == null ? "is on or after" : to != null && from == null ? "is on or before" : "is";
    }
    case "subject":
      return "is";
    case "archived":
      return "are";
  }
}

/** The filter with `field`'s operator moved to the next one, or `null` where
 *  the operator is fixed and so drawn as plain text. One tag has no "all". */
export function nextOp(filter: TaskFilter, field: FilterField): TaskFilter | null {
  if (field === "status") return { ...filter, statusNot: !filter.statusNot };
  if (field === "project") return { ...filter, projectNot: !filter.projectNot };
  if (field !== "tags") return null;
  const cycle: TagMode[] = filter.tags.length > 1 ? ["any", "all", "none"] : ["any", "none"];
  // One tag's "all" reads as "include", so it moves on as "any" would.
  const at = Math.max(0, cycle.indexOf(filter.tagMode));
  return { ...filter, tagMode: cycle[(at + 1) % cycle.length] };
}

/** One or two values by name, past two a count: "Exam, Assignment", "3 tags". */
export function valuesText(field: FilterField, names: readonly string[]): string {
  const plural = PLURALS[field];
  if (names.length > 2 && plural) return `${names.length} ${plural}`;
  return names.join(", ");
}

/** A due chip's value: the preset's name, or the custom range's days. */
export function dueText(filter: TaskFilter): string {
  if (filter.due === "any") return "";
  if (filter.due !== "custom") return DUE_LABELS[filter.due];
  const { from, to } = normaliseRange(filter.dueRange);
  const day = (ms: number) => weekdayDate(new Date(ms));
  if (from != null && to != null) return from === to ? day(from) : `${day(from)} – ${day(to)}`;
  if (from != null) return day(from);
  if (to != null) return day(to);
  return "Custom range";
}

/** A value's id in Filter's list of fields, where values are found by typing. */
export const valueKey = (field: FilterField, id: string) => `${field}:${id}`;

export function parseValueKey(key: string): { field: FilterField; id: string } | null {
  const at = key.indexOf(":");
  if (at < 0) return null;
  const field = key.slice(0, at) as FilterField;
  return field in FIELD_LABELS ? { field, id: key.slice(at + 1) } : null;
}

/**
 * The filter with one more value of `field`, as picking a value typed into
 * the list of fields does: added to a multi field, set on a single one. A
 * project id or subject code arrives as the string the picker row carries.
 */
export function addValue(filter: TaskFilter, field: FilterField, id: string, archivedProjects: ReadonlySet<number> = new Set(),
  columns?: readonly ProjectColumn[]): TaskFilter {
  switch (field) {
    case "status":
      return filter.status.includes(id) ? filter : { ...filter, status: toggleStatusFilter(filter.status, id, columns) };
    case "tags": {
      const tag = Number(id);
      return filter.tags.includes(tag) ? filter : { ...filter, tags: [...filter.tags, tag] };
    }
    case "project": {
      const choice = id === "unfiled" ? "unfiled" : Number(id);
      return filter.projects.includes(choice) ? filter : pickProject(filter, choice, true, archivedProjects);
    }
    case "subject":
      return pickSubjectFilter(filter, id);
    case "due":
      return { ...filter, due: id as DueFilter };
    case "archived":
      return { ...filter, showArchived: id === "shown" };
  }
}
