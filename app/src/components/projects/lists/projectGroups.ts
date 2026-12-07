import { sqliteUtcToMs } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import type { ProjectBranch } from "./projectTableData";

/**
 * A project's status as the list shows it, derived rather than stored: the
 * row's `status` is only active or archived. Complete is a project with tasks,
 * every one of them (subtasks included) done.
 */
export type ProjectStatus = "active" | "complete" | "archived";

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  active: "Active",
  complete: "Complete",
  archived: "Archived",
};

export function projectStatus({ project, progress }: Pick<ProjectBranch, "project" | "progress">): ProjectStatus {
  if (project.status === "archived") return "archived";
  return progress.total > 0 && progress.done === progress.total ? "complete" : "active";
}

export const PROJECT_GROUP_BYS = ["subject", "status", "due", "none"] as const;
export type ProjectGroupBy = (typeof PROJECT_GROUP_BYS)[number];

export const PROJECT_GROUP_LABELS: Record<ProjectGroupBy, string> = {
  subject: "Subject",
  status: "Status",
  due: "Due month",
  none: "None",
};

export function isProjectGroupBy(value: unknown): value is ProjectGroupBy {
  return (PROJECT_GROUP_BYS as readonly unknown[]).includes(value);
}

/** What a band draws beside its label. */
export type GroupMark =
  | { kind: "subject"; code: string }
  | { kind: "personal" }
  | { kind: "status"; status: ProjectStatus }
  | { kind: "month" }
  | { kind: "none" };

export interface ProjectGroup {
  /** Stable across renders and groupings, for the folded set. */
  key: string;
  label: string;
  mark: GroupMark;
  /** `false` for the one unlabelled group of "None": its rows have no band. */
  band: boolean;
  branches: ProjectBranch[];
}

/** A subject as the bands name and order it; the caller's order is the band order. */
export interface GroupSubject {
  id: number;
  code: string;
  name: string;
}

export const ARCHIVED_KEY = "archived";

/**
 * `branches` (already sorted) in bands. Archived projects are always the last
 * band, whatever the grouping, as is "Personal" before it under Subject and
 * "No due date" under Due month. Empty bands are left out.
 */
export function groupProjects(branches: readonly ProjectBranch[], by: ProjectGroupBy,
  subjects: readonly GroupSubject[], now: Date = new Date()): ProjectGroup[] {
  const live = branches.filter(b => b.project.status !== "archived");
  const archived = branches.filter(b => b.project.status === "archived");
  const groups = new Map<string, ProjectGroup>();
  const add = (key: string, label: string, mark: GroupMark, branch: ProjectBranch, band = true) => {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, label, mark, band, branches: [] }));
    group.branches.push(branch);
  };
  const subjectById = new Map(subjects.map(s => [s.id, s]));
  for (const branch of live) {
    const { project } = branch;
    if (by === "subject") {
      const subject = project.subject_id == null ? null : subjectById.get(project.subject_id);
      if (project.subject_id == null || !project.subject_code) add("personal", "Personal", { kind: "personal" }, branch);
      else add(`subject:${project.subject_id}`, subject?.name ?? project.subject_code,
        { kind: "subject", code: subject?.code ?? project.subject_code }, branch);
    } else if (by === "status") {
      const status = projectStatus(branch);
      add(`status:${status}`, STATUS_LABELS[status], { kind: "status", status }, branch);
    } else if (by === "due") {
      const ms = sqliteUtcToMs(project.due_at);
      if (ms == null) { add("nodate", "No due date", { kind: "month" }, branch); continue; }
      const d = new Date(ms);
      const opts: Intl.DateTimeFormatOptions = { month: "long" };
      if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
      const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      add(`month:${month}`, d.toLocaleDateString(displayLocale, opts), { kind: "month" }, branch);
    } else add("all", "", { kind: "none" }, branch, false);
  }
  const subjectRank = new Map(subjects.map((s, i) => [`subject:${s.id}`, i]));
  const rank = (g: ProjectGroup): [number, number | string] => {
    switch (by) {
      case "subject":
        if (g.key === "personal") return [2, 0];
        return subjectRank.has(g.key) ? [0, subjectRank.get(g.key)!] : [1, g.label.toLowerCase()];
      case "status": return [g.key === "status:active" ? 0 : 1, 0];
      case "due": return g.key === "nodate" ? [1, 0] : [0, g.key];
      case "none": return [0, 0];
    }
  };
  const ordered = [...groups.values()].sort((a, b) => {
    const [ra, sa] = rank(a), [rb, sb] = rank(b);
    return ra - rb || (sa < sb ? -1 : sa > sb ? 1 : 0);
  });
  if (archived.length) ordered.push({ key: ARCHIVED_KEY, label: "Archived",
    mark: { kind: "status", status: "archived" }, band: true, branches: archived });
  return ordered;
}
