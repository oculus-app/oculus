import { displayCode, sqliteUtcToMs, startOfDay } from "@/lib/format/format";
import { addDays, startOfWeek } from "@/lib/planning/calendar/dates";
import { DEFAULT_TIME } from "@/components/ui/picker/datePicks";
import type { DbProject, DbTaskTag, DbTaskWithProject, ProjectColumn } from "@/lib/planning/projects";
import { columnVariant, type ColumnVariant } from "./columnVariant";
import { UNIVERSAL_COLUMNS, projectLabel, universalColumnOf } from "./universalTasks";

export const GROUP_BYS = ["status", "project", "subject", "tag", "due", "none"] as const;

export type GroupBy = (typeof GROUP_BYS)[number];

export const GROUP_LABELS: Record<GroupBy, string> = {
  status: "Status",
  project: "Project",
  subject: "Subject",
  tag: "Tag",
  due: "Due date",
  none: "None",
};

export function isGroupBy(value: unknown): value is GroupBy {
  return (GROUP_BYS as readonly unknown[]).includes(value);
}

const DUE_BUCKETS = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "later", label: "Later" },
  { key: "earlier", label: "Earlier" },
  { key: "none", label: "No date" },
] as const;

export type DueBucket = (typeof DUE_BUCKETS)[number]["key"];

/** What a band draws before its label. */
export type GroupMark =
  | { kind: "status"; variant: ColumnVariant | null }
  | { kind: "project"; project: Pick<DbProject, "id" | "subject_code"> }
  | { kind: "unfiled" }
  | { kind: "subject"; code: string }
  | { kind: "personal" }
  | { kind: "tag"; color: DbTaskTag["color"] }
  | { kind: "untagged" }
  | { kind: "due"; bucket: DueBucket }
  | { kind: "none" };

/** What a task added from a band's `+` is created with. */
export interface GroupPreset {
  columnId?: string;
  /** `null` is unfiled; absent leaves the page's own choice. */
  projectId?: number | null;
  tagIds?: number[];
  dueAt?: string;
}

/** A new task from a band's `+` (or a board column): its title and the group's value. */
export type NewTaskInput = GroupPreset & { title: string };

export interface TaskGroup {
  /** Stable across renders, for the folded set. */
  key: string;
  label: string;
  mark: GroupMark;
  /** The tasks in it, in the order the caller passed them. */
  tasks: DbTaskWithProject[];
  /** `null` when a task cannot be created with this group's value (a subject,
   *  an Earlier date): the band has no `+`. */
  preset: GroupPreset | null;
}

/** A subject as the Subject bands name and order it; the caller's order is the band order. */
export interface GroupSubject {
  id: number;
  code: string;
  name: string;
  /** A past subject gets a band only while it has tasks. */
  current: boolean;
}

export interface GroupContext {
  projectById: Map<number, DbProject>;
  tags: readonly DbTaskTag[];
  now: number;
  /** One board's columns (a project's Tasks tab); otherwise the universal five. */
  columns?: readonly ProjectColumn[];
  /** For Subject's labels and order. */
  subjects?: readonly GroupSubject[];
  /** Keep every band the grouping can have, with no tasks. */
  showEmpty?: boolean;
  /** A scoped list's projects (a project's Tasks tab): the only empty Project
   *  bands, with none for No project or for subjects. Every live one when unset. */
  emptyProjects?: readonly DbProject[];
}

/**
 * Where a task's due date falls. Overdue means unfinished and past the
 * moment, like the red on `DueChip`; a finished task that is past due is
 * Earlier, so Overdue never lists work that is done. The rest are calendar
 * days, "This week" being the calendar's week after today.
 */
export function dueBucket(task: DbTaskWithProject, now: number): DueBucket {
  const ms = sqliteUtcToMs(task.due_at);
  if (ms == null) return "none";
  if (ms < now && task.done_at == null) return "overdue";
  const today = new Date(now);
  const from = startOfDay(today).getTime();
  if (ms < from) return "earlier";
  if (ms < addDays(today, 1).getTime()) return "today";
  if (ms < addDays(startOfWeek(today), 7).getTime()) return "week";
  return "later";
}

/** A due date inside `bucket` for a task added there, at the pickers' 23:59;
 *  `null` where there is none to give (Earlier, or This week on its last day). */
export function bucketDue(bucket: DueBucket, now: number): string | null | undefined {
  const today = new Date(now);
  const endOf = (day: Date) => {
    const d = new Date(day);
    d.setHours(DEFAULT_TIME.end.h, DEFAULT_TIME.end.m, 0, 0);
    return d.toISOString();
  };
  const weekEnd = addDays(startOfWeek(today), 6);
  switch (bucket) {
    case "overdue": return endOf(addDays(today, -1));
    case "today": return endOf(today);
    case "week": return weekEnd > startOfDay(today) ? endOf(weekEnd) : null;
    case "later": return endOf(addDays(weekEnd, 7));
    case "earlier": return null;
    case "none": return undefined;
  }
}

/** Status bands put the work furthest along first: active columns from the
 *  board's last to its first, then the backlog, then done and canceled. */
export function statusBandOrder(columns: readonly ProjectColumn[]): string[] {
  const of = (kind: ProjectColumn["kind"]) => columns.filter((c) => c.kind === kind).map((c) => c.id);
  return [...of("active").reverse(), ...of("backlog"), ...of("done"), ...of("canceled")];
}

function subjectKey(task: DbTaskWithProject): string {
  if (task.project_id == null) return "unfiled";
  if (task.project_subject_id == null || !task.project_subject_code) return "personal";
  return `s${task.project_subject_id}`;
}

/**
 * `tasks` split into groups, each holding its tasks in the order given; a
 * task with several tags is in each tag's group. `"none"` is one unlabeled
 * group. Empty groups are left out unless `showEmpty`, which keeps every
 * column, live project, current subject, tag and date bucket.
 */
export function groupTasks(tasks: readonly DbTaskWithProject[], by: GroupBy, ctx: GroupContext): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  const open = (key: string, label: string, mark: GroupMark, preset: GroupPreset | null) => {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, label, mark, tasks: [], preset }));
    return group;
  };
  const columns = ctx.columns ?? UNIVERSAL_COLUMNS;
  const subjectById = new Map((ctx.subjects ?? []).map((s) => [s.id, s]));

  const statusGroup = (column: ProjectColumn) =>
    open(column.id, column.name, { kind: "status", variant: columnVariant(columns, column.id) }, { columnId: column.id });
  const projectGroup = (id: number | null, label: string, subjectCode: string | null) =>
    id == null
      ? open("unfiled", "No project", { kind: "unfiled" }, { projectId: null })
      : open(`p${id}`, label, { kind: "project", project: { id, subject_code: subjectCode } }, { projectId: id });
  const subjectGroup = (key: string, id: number | null, code: string | null) => {
    if (key === "unfiled") return open(key, "No project", { kind: "unfiled" }, null);
    if (key === "personal") return open(key, "Personal", { kind: "personal" }, null);
    const subject = id == null ? undefined : subjectById.get(id);
    return open(key, subject?.name ?? displayCode(code ?? ""), { kind: "subject", code: subject?.code ?? code ?? "" }, null);
  };
  const tagGroup = (tag: DbTaskTag | null) =>
    tag ? open(`t${tag.id}`, tag.name, { kind: "tag", color: tag.color }, { tagIds: [tag.id] }) : open("none", "No tag", { kind: "untagged" }, {});
  const dueGroup = (bucket: DueBucket) => {
    const due = bucketDue(bucket, ctx.now);
    return open(bucket, DUE_BUCKETS.find((b) => b.key === bucket)!.label, { kind: "due", bucket }, due === null ? null : due ? { dueAt: due } : {});
  };

  if (ctx.showEmpty) {
    switch (by) {
      case "status": for (const c of columns) statusGroup(c); break;
      case "project":
        if (!ctx.emptyProjects) projectGroup(null, "", null);
        for (const p of ctx.emptyProjects ?? [...ctx.projectById.values()].filter((p) => p.status !== "archived")) {
          projectGroup(p.id, p.name, p.subject_code);
        }
        break;
      case "subject":
        if (ctx.emptyProjects) break;
        for (const s of ctx.subjects ?? []) if (s.current) subjectGroup(`s${s.id}`, s.id, s.code);
        subjectGroup("personal", null, null);
        subjectGroup("unfiled", null, null);
        break;
      case "tag": for (const tag of ctx.tags) tagGroup(tag); tagGroup(null); break;
      case "due": for (const b of DUE_BUCKETS) dueGroup(b.key); break;
      case "none": break;
    }
  }

  for (const t of tasks) {
    switch (by) {
      case "none": open("all", "", { kind: "none" }, {}).tasks.push(t); break;
      case "status": {
        const column = ctx.columns?.find((c) => c.id === t.column_id) ?? universalColumnOf(t, ctx.projectById);
        statusGroup(column).tasks.push(t);
        break;
      }
      case "project": projectGroup(t.project_id, projectLabel(t), t.project_subject_code).tasks.push(t); break;
      case "subject": subjectGroup(subjectKey(t), t.project_subject_id, t.project_subject_code).tasks.push(t); break;
      case "tag": {
        const known = t.tag_ids.flatMap((id) => ctx.tags.find((g) => g.id === id) ?? []);
        if (known.length === 0) tagGroup(null).tasks.push(t);
        for (const tag of known) tagGroup(tag).tasks.push(t);
        break;
      }
      case "due": dueGroup(dueBucket(t, ctx.now)).tasks.push(t); break;
    }
  }

  const list = [...groups.values()];
  const byOrder = (order: readonly string[]) => {
    const rank = (key: string) => order.indexOf(key);
    list.sort((a, b) => rank(a.key) - rank(b.key));
  };
  switch (by) {
    case "status": byOrder(statusBandOrder(columns)); break;
    case "tag": byOrder([...ctx.tags.map((g) => `t${g.id}`), "none"]); break;
    case "due": byOrder(DUE_BUCKETS.map((b) => b.key)); break;
    case "project":
      // No project first, then by name.
      list.sort((a, b) => (a.key === "unfiled" ? -1 : b.key === "unfiled" ? 1 : a.label.localeCompare(b.label)));
      break;
    case "subject": {
      // The caller's subjects in order, unknown ones by name, then Personal and No project.
      const rank = new Map((ctx.subjects ?? []).map((s, i) => [`s${s.id}`, i]));
      const tier = (key: string) => (key === "unfiled" ? 3 : key === "personal" ? 2 : rank.has(key) ? 0 : 1);
      list.sort((a, b) => tier(a.key) - tier(b.key) || (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0) || a.label.localeCompare(b.label));
      break;
    }
    case "none": break;
  }
  return list;
}
