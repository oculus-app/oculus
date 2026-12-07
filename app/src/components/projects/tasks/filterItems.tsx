import { useMemo, useState, type ReactNode } from "react";
import { Archive, CalendarBlank, Cube, GraduationCap, Tag, User } from "@phosphor-icons/react";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { parseDate, weekdayDate } from "@/components/ui/picker/datePicks";
import type { PropertyMenuProps } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import { displayCode, displayName, startOfDay } from "@/lib/format/format";
import type { DbProject, DbTaskTag, ProjectColumn } from "@/lib/planning/projects";
import { statusItems } from "../board/StatusPill";
import { ARCHIVED_SECTION, NO_PROJECT, projectItems } from "../nav/ProjectPicker";
import { tagItems } from "../tags/TagPicker";
import { TaskGlyph } from "./TaskMarks";
import { DueRangeFields } from "./DueRange";
import type { TaskFilterCounts } from "./filterCounts";
import { addValue, DUE_LABELS, FIELD_LABELS, valueKey } from "./filterFields";
import { pickProject, pickTag, toggleStatusFilter, type FilterField, type TaskFilter } from "./filterRules";

/** A subject as Filter lists it. */
export type FilterSubject = { id: number; code: string; name: string; is_current: number | boolean };

/** What one list's Filter offers and the values it draws from. */
export interface FilterScope {
  /** In the order the field list shows them. */
  fields: readonly FilterField[];
  columns: readonly ProjectColumn[];
  tags: readonly DbTaskTag[];
  projects?: readonly DbProject[];
  subjects?: readonly FilterSubject[];
  /** Hints beside values; a value without one shows none. */
  counts?: TaskFilterCounts;
  /** A line under the field list saying what the fields match. */
  note?: string;
}

export const PAST_SUBJECTS = "Past subjects";

export function fieldIcon(field: FilterField, size = 14): ReactNode {
  switch (field) {
    case "status": return <TaskGlyph variant="todo" size={size} />;
    case "tags": return <Tag size={size} />;
    case "project": return <Cube size={size} />;
    case "subject": return <GraduationCap size={size} />;
    case "due": return <CalendarBlank size={size} />;
    case "archived": return <Archive size={size} />;
  }
}

const hint = (count: number | undefined) => (count ? String(count) : undefined);
const archivedIds = (projects: readonly DbProject[] = []) =>
  new Set(projects.filter((p) => p.status === "archived").map((p) => p.id));

/** A project filter's row ids: "unfiled" is the picker's `NO_PROJECT`. */
const projectRowId = (choice: number | "unfiled") => (choice === "unfiled" ? NO_PROJECT : String(choice));
const projectChoice = (id: string) => (id === NO_PROJECT ? ("unfiled" as const) : Number(id));

/**
 * The values `field` can take, as picker rows: board statuses, the tag
 * registry, projects (only those with matching tasks, while counts say so,
 * archived folded), Personal and each subject by code (past terms folded),
 * the due presets, archived projects shown. Ids are what the filter stores,
 * a subject's being its code.
 */
export function valueItems(field: FilterField, scope: FilterScope, filter: TaskFilter): PickerItem[] {
  const { counts } = scope;
  switch (field) {
    case "status":
      return statusItems(scope.columns).map((item) => ({ ...item, hint: hint(counts?.statuses.get(item.id)) }));
    case "tags":
      return tagItems(scope.tags, counts?.tags);
    case "project": {
      const picked = new Set(filter.projects.map(projectRowId));
      const listed = (scope.projects ?? []).filter((p) => !counts || counts.projects.get(p.id) || picked.has(String(p.id)));
      const subjects = (scope.subjects ?? []).map((s) => ({ id: s.id, code: s.code, name: s.name }));
      return projectItems(listed, subjects, null)
        .filter((item) => item.id !== NO_PROJECT || !counts || counts.projects.get(null) || picked.has(NO_PROJECT))
        .map((item) => ({ ...item, hint: item.hint ?? hint(counts?.projects.get(item.id === NO_PROJECT ? null : Number(item.id))) }));
    }
    case "subject": {
      const item = (s: FilterSubject, section?: string): PickerItem => ({
        id: s.code,
        label: displayCode(s.code),
        icon: <SubjectIcon code={s.code} size={14} />,
        hint: hint(counts?.subjects.get(s.code)),
        keywords: [displayName(s.name, s.code), s.code],
        section,
      });
      const subjects = scope.subjects ?? [];
      return [
        { id: "personal", label: "Personal", icon: <User size={14} className="text-muted-foreground" />, keywords: ["No subject"], hint: hint(counts?.subjects.get(null)) },
        ...subjects.filter((s) => s.is_current).map((s) => item(s)),
        ...subjects.filter((s) => !s.is_current).map((s) => item(s, PAST_SUBJECTS)),
      ];
    }
    case "due":
      return (Object.keys(DUE_LABELS) as (keyof typeof DUE_LABELS)[]).map((id) => ({ id, label: DUE_LABELS[id] }));
    case "archived":
      return [
        { id: "shown", label: "Shown" },
        { id: "hidden", label: "Hidden" },
      ];
  }
}

/**
 * Filter's first list: one row per field, and every field's values listed
 * only when typed (`searchOnly`), hinted with their field, so "todo" or a
 * tag's name is one pick away. A custom due range is not a typed value.
 */
export function fieldListItems(scope: FilterScope, filter: TaskFilter): PickerItem[] {
  const fields: PickerItem[] = scope.fields.map((field) => ({ id: field, label: FIELD_LABELS[field], icon: fieldIcon(field) }));
  const values = scope.fields.flatMap((field) =>
    valueItems(field, scope, filter)
      .filter((item) => !(field === "due" && item.id === "custom") && !(field === "archived" && item.id === "hidden"))
      .map((item) => ({ ...item, id: valueKey(field, item.id), hint: FIELD_LABELS[field], section: undefined, searchOnly: true })),
  );
  return [...fields, ...values];
}

/** Picking a typed value in the field list: the filter with it added. */
export function applyTypedValue(filter: TaskFilter, field: FilterField, id: string, scope: FilterScope): TaskFilter {
  return addValue(filter, field, field === "project" ? String(projectChoice(id)) : id, archivedIds(scope.projects), scope.columns);
}

/** Due's typed rows: "On", "On or before", "On or after" the day the query names. */
function dueParse(query: string): PickerItem[] {
  const d = parseDate(query, new Date(), { h: 0, m: 0 });
  if (!d) return [];
  const ms = startOfDay(d).getTime();
  const day = weekdayDate(d);
  return [
    { id: `on:${ms}`, label: `On ${day}` },
    { id: `before:${ms}`, label: `On or before ${day}` },
    { id: `after:${ms}`, label: `On or after ${day}` },
  ];
}

/**
 * One field's values as the props of a `PropertyMenu`: multi-select for
 * status, tags and projects, single for subject (one, as the URL holds it),
 * due and archived. Due takes a typed day too, and Custom range… swaps the
 * list for the From and To days; the second element puts the list back,
 * for the caller to call when its menu closes.
 */
export function useValuesMenu(field: FilterField, filter: TaskFilter, onChange: (next: TaskFilter) => void, scope: FilterScope): [PropertyMenuProps, () => void] {
  const [range, setRange] = useState(false);
  const menu = valuesMenu(field, filter, onChange, scope, useMemo(() => valueItems(field, scope, filter), [field, scope, filter]), range, setRange);
  return [menu, () => setRange(false)];
}

function valuesMenu(
  field: FilterField,
  filter: TaskFilter,
  onChange: (next: TaskFilter) => void,
  scope: FilterScope,
  items: PickerItem[],
  range: boolean,
  setRange: (on: boolean) => void,
): PropertyMenuProps {
  const placeholder = `${FIELD_LABELS[field]}…`;
  const label = `Filter by ${FIELD_LABELS[field].toLowerCase()}`;
  switch (field) {
    case "status":
      return {
        items, placeholder, label, value: [...filter.status],
        onToggle: (id) => {
          const status = toggleStatusFilter(filter.status, id, scope.columns);
          onChange({ ...filter, status, statusNot: status.length ? filter.statusNot : false });
        },
      };
    case "tags":
      return { items, placeholder, label, value: filter.tags.map(String), onToggle: (id, on) => onChange(pickTag(filter, Number(id), on)) };
    case "project":
      return {
        items, placeholder, label, foldable: [ARCHIVED_SECTION], value: filter.projects.map(projectRowId),
        onToggle: (id, on) => onChange(pickProject(filter, projectChoice(id), on, archivedIds(scope.projects))),
      };
    case "subject":
      return {
        items, placeholder, label, foldable: [PAST_SUBJECTS], value: filter.subject === "any" ? null : filter.subject,
        onPick: (id) => onChange(applyTypedValue(filter, "subject", id, scope)),
      };
    case "archived":
      return {
        items, placeholder, label, value: filter.showArchived ? "shown" : "hidden",
        onPick: (id) => onChange({ ...filter, showArchived: id === "shown" }),
      };
    case "due":
      return {
        items, placeholder: "Due… or type a day", label, parse: dueParse,
        // A custom range stays pickable, to reopen its days.
        value: filter.due === "any" || filter.due === "custom" ? null : filter.due,
        view: range ? (
          <div className="p-3">
            <p className="pb-1 text-[12px] text-muted-foreground">Due between</p>
            <DueRangeFields range={filter.dueRange} onChange={(dueRange) => onChange({ ...filter, due: "custom", dueRange })} />
          </div>
        ) : undefined,
        onBack: () => setRange(false),
        onPick: (id) => {
          const [kind, at] = id.split(":");
          if (at) {
            const ms = Number(at);
            const dueRange = { from: kind === "before" ? null : ms, to: kind === "after" ? null : ms };
            onChange({ ...filter, due: "custom", dueRange });
            return;
          }
          onChange({ ...filter, due: id as TaskFilter["due"] });
          if (id === "custom") {
            setRange(true);
            return false;
          }
        },
      };
  }
}
