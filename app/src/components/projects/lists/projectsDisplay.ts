import { isSortKey, type SortKey, type TaskSort } from "../tasks/taskSort";
import { isProjectGroupBy, type ProjectGroupBy } from "./projectGroups";

/** How the Projects list is drawn, kept as JSON under its own key and read
 *  back field by field, as the Tasks page's Display is (`../display/settings.ts`). */
export const PROJECTS_DISPLAY_KEY = "oculus-projects-display";

export interface ProjectsDisplay {
  group: ProjectGroupBy;
  sort: TaskSort;
}

/** What a project can be sorted by; `title` is its name. */
export const PROJECT_SORT_KEYS = ["due", "title", "updated", "created"] as const satisfies readonly SortKey[];

export const PROJECT_SORT_LABELS: Record<(typeof PROJECT_SORT_KEYS)[number], string> = {
  due: "Due",
  title: "Name",
  updated: "Updated",
  created: "Created",
};

function isProjectSortKey(value: unknown): value is (typeof PROJECT_SORT_KEYS)[number] {
  return isSortKey(value) && (PROJECT_SORT_KEYS as readonly SortKey[]).includes(value);
}

export const DEFAULT_PROJECTS_DISPLAY: ProjectsDisplay = { group: "subject", sort: { key: "due", dir: "asc" } };

export function readProjectsDisplay(raw: string | null): ProjectsDisplay {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw == null ? null : JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
  } catch {
    // Malformed JSON: every field takes its default.
  }
  const sort = stored.sort as Record<string, unknown> | null | undefined;
  const defaults = DEFAULT_PROJECTS_DISPLAY;
  return {
    group: isProjectGroupBy(stored.group) ? stored.group : defaults.group,
    sort: {
      key: isProjectSortKey(sort?.key) ? sort.key : defaults.sort.key,
      dir: sort?.dir === "asc" || sort?.dir === "desc" ? sort.dir : defaults.sort.dir,
    },
  };
}

export const writeProjectsDisplay = (display: ProjectsDisplay) => JSON.stringify(display);
