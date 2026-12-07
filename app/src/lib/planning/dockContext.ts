import {
  chipOp,
  dueText,
  FIELD_LABELS,
} from "@/components/projects/tasks/filterFields";
import {
  appliedFields,
  normaliseRange,
  type FilterField,
  type TaskFilter,
} from "@/components/projects/tasks/filterRules";
import { displayCode } from "@/lib/format/format";
import type { DbProject, DbTaskTag, ProjectColumn } from "@/lib/planning/projects";

/**
 * Pure builders for what the Tasks chat dock shows the student and sends to
 * the agent (`SendOptions.context`). Names tasks by id and title only — the
 * agent reads the rest with `oculus task`. docs/projects.md, "The chat dock".
 */

export interface DockSelectedTask {
  id: number;
  title: string;
}

export interface DockFilterContext {
  filter: TaskFilter;
  /** Which fields this page offers (a project's Tasks tab omits Project and Subject). */
  fields: readonly FilterField[];
  columns: readonly Pick<ProjectColumn, "id" | "name">[];
  tags: readonly Pick<DbTaskTag, "id" | "name">[];
  projects?: readonly Pick<DbProject, "id" | "name">[];
}

export type DockPage =
  | {
      kind: "tasks";
      /** Active `?tag=` scope, when viewing one tag. */
      tag?: { id: number; name: string } | null;
      /** Active `?subject=` scope: `"personal"`, a subject code, or null. */
      subjectScope?: "personal" | string | null;
      subjectId?: number | null;
      filters?: DockFilterContext | null;
      query?: string;
    }
  | {
      kind: "projects";
      subjectScope?: "personal" | string | null;
      subjectId?: number | null;
      filters?: DockFilterContext | null;
      query?: string;
    }
  | {
      kind: "project";
      project: { id: number; name: string; subjectCode?: string | null; subjectId?: number | null };
      tab?: "overview" | "tasks";
      filters?: DockFilterContext | null;
      query?: string;
    }
  | {
      kind: "task";
      task: { id: number; title: string };
      project?: { id: number; name: string; subjectCode?: string | null; subjectId?: number | null } | null;
      parent?: { id: number; title: string } | null;
    };

const UNKNOWN_SUBJECT = "Unknown subject";

function subjectText(subject: "personal" | string): string | null {
  if (!subject || subject === "any" || subject === UNKNOWN_SUBJECT) return null;
  return subject === "personal" ? "Personal" : displayCode(subject);
}

/** Applied filters in the exact grammar of `TaskFilterChips` (`filterFields.ts`),
 *  naming every picked value rather than collapsing past two. */
export function filterChipTexts(ctx: DockFilterContext): string[] {
  const { filter, fields, columns, tags, projects } = ctx;
  const out: string[] = [];
  for (const field of appliedFields(filter)) {
    if (!fields.includes(field)) continue;
    const op = chipOp(filter, field);
    let value: string | null = null;
    if (field === "status") {
      const names = filter.status.map((id) => columns.find((c) => c.id === id)?.name ?? id);
      if (names.length) value = names.join(", ");
    } else if (field === "tags") {
      const names = filter.tags.map((id) => tags.find((t) => t.id === id)?.name ?? `#${id}`);
      if (names.length) value = names.join(", ");
    } else if (field === "project") {
      const names = filter.projects.map((choice) =>
        choice === "unfiled" ? "No project" : projects?.find((p) => p.id === choice)?.name ?? "Unknown project",
      );
      if (names.length) value = names.join(", ");
    } else if (field === "subject") {
      value = subjectText(filter.subject);
    } else if (field === "due") {
      if (filter.due === "custom") {
        const { from, to } = normaliseRange(filter.dueRange);
        if (from == null && to == null) continue;
      }
      value = dueText(filter);
    } else if (field === "archived") {
      value = "shown";
    }
    if (value) out.push(`${FIELD_LABELS[field]} ${op} ${value}`);
  }
  return out;
}

function dedupeSelected(selected: readonly DockSelectedTask[]): DockSelectedTask[] {
  const seen = new Set<number>();
  const out: DockSelectedTask[] = [];
  for (const task of selected) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    out.push(task);
  }
  return out;
}

function pageLine(page: DockPage): string {
  switch (page.kind) {
    case "tasks":
      return page.tag ? `Tag "${page.tag.name}" (id ${page.tag.id})` : "All tasks";
    case "projects":
      return "Projects";
    case "project": {
      const sub = page.project.subjectCode ? `, ${displayCode(page.project.subjectCode)}` : "";
      const tab = page.tab ? ` — ${page.tab === "tasks" ? "Tasks" : "Overview"}` : "";
      return `Project "${page.project.name}" (id ${page.project.id}${sub})${tab}`;
    }
    case "task": {
      const proj = page.project
        ? ` in project "${page.project.name}" (id ${page.project.id}${
            page.project.subjectCode ? `, ${displayCode(page.project.subjectCode)}` : ""
          })`
        : " (unfiled)";
      const parent = page.parent ? ` (subtask of #${page.parent.id} "${page.parent.title}")` : "";
      return `Task #${page.task.id} "${page.task.title}"${proj}${parent}`;
    }
  }
}

/** The text sent in `SendOptions.context` for a message from the Tasks dock,
 *  read at send time and never stored in the user row. */
export function buildDockContext(
  page: DockPage | null,
  selected: readonly DockSelectedTask[] = [],
): string | null {
  const picks = dedupeSelected(selected);
  if (!page && picks.length === 0) return null;

  const lines: string[] = ["Sent from the Tasks dock."];
  if (page) {
    lines.push(`Page: ${pageLine(page)}`);
    const chips = page.kind !== "task" && page.filters ? filterChipTexts(page.filters) : [];
    // Include `?subject=` scope if not already expressed as a Subject filter chip.
    if (page.kind === "tasks" || page.kind === "projects") {
      const scoped = page.subjectScope ? subjectText(page.subjectScope) : null;
      const inChips = page.filters?.fields.includes("subject") && page.filters.filter.subject !== "any";
      if (scoped && !inChips) lines.push(`Scope: Subject is ${scoped}`);
    }
    if (chips.length > 0) lines.push(`Filters: ${chips.join("; ")}`);
    const q = page.kind !== "task" ? page.query?.trim() : "";
    if (q) lines.push(`Search: "${q}"`);
  }

  if (picks.length > 0) {
    lines.push(`Selected tasks (${picks.length}):`);
    for (const task of picks) lines.push(`- #${task.id} ${task.title}`);
  }

  return lines.join("\n");
}

function pageShortName(page: DockPage): string {
  switch (page.kind) {
    case "tasks":
      return page.tag ? page.tag.name : "All tasks";
    case "projects":
      return "Projects";
    case "project":
      return page.project.name;
    case "task":
      return page.task.title;
  }
}

/** The panel header's second line ("Sees All tasks", "Sees All tasks · 3 selected",
 *  "Sees <task title>") plus its fuller hover title, read from the same state. */
export function dockSeesLine(
  page: DockPage | null,
  selectedCount = 0,
): { text: string; title: string } | null {
  if (!page) {
    if (selectedCount <= 0) return null;
    const text = `Sees ${selectedCount} selected`;
    return { text, title: text };
  }

  const base = pageShortName(page);
  const chips = page.kind !== "task" && page.filters ? filterChipTexts(page.filters) : [];
  const q = page.kind !== "task" ? page.query?.trim() ?? "" : "";

  const subjectLabel =
    page.kind === "tasks" || page.kind === "projects"
      ? subjectText(
          page.filters?.filter.subject && page.filters.filter.subject !== "any"
            ? page.filters.filter.subject
            : page.subjectScope ?? "any",
        )
      : null;

  const shortParts: string[] = [base];
  if (subjectLabel) shortParts.push(subjectLabel);
  if (selectedCount > 0) {
    shortParts.push(`${selectedCount} selected`);
  } else {
    const nonSubjectChips = chips.filter((c) => !c.startsWith(`${FIELD_LABELS.subject} `));
    if (nonSubjectChips.length > 0 || q) shortParts.push("filtered");
  }

  const fullParts: string[] = [base, ...chips];
  if (subjectLabel && !chips.some((c) => c.startsWith(`${FIELD_LABELS.subject} `))) {
    fullParts.push(`Subject is ${subjectLabel}`);
  }
  if (q) fullParts.push(`Search "${q}"`);
  if (selectedCount > 0) fullParts.push(`${selectedCount} selected`);

  return {
    text: `Sees ${shortParts.join(" · ")}`,
    title: `Sees ${fullParts.join(" · ")}`,
  };
}

/** The closed dock's label, carrying the selection count when rows are selected. */
export function dockPillLabel(selectedCount: number): string {
  if (selectedCount <= 0) return "Ask about your tasks";
  return selectedCount === 1 ? "Ask about 1 task" : `Ask about ${selectedCount} tasks`;
}

/** The composer's placeholder in the open dock. */
export function dockPlaceholder(
  page: DockPage | null,
  selectedCount: number,
  hasThread: boolean,
): string {
  if (selectedCount > 0) {
    return selectedCount === 1 ? "Ask about the selected task" : `Ask about the ${selectedCount} selected tasks`;
  }
  if (hasThread) return "Reply…";
  if (page?.kind === "task") return "Ask about this task";
  if (page?.kind === "project") return "Ask about this project";
  if (page?.kind === "projects") return "Ask about your projects";
  return "Ask about your tasks";
}

/** The subject id the active page scopes to (for filing a new thread), if any. */
export function dockPageSubjectId(page: DockPage | null): number | null {
  if (!page) return null;
  if (page.kind === "tasks" || page.kind === "projects") return page.subjectId ?? null;
  if (page.kind === "project") return page.project.subjectId ?? null;
  return page.project?.subjectId ?? null;
}
