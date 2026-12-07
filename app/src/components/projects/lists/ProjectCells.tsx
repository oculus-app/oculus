import { Archive, CalendarBlank, User } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { fmtFullStamp, sqliteUtcToMs } from "@/lib/format/format";
import { dueLabel } from "@/lib/format/dueLabel";
import type { SubtaskProgress } from "../tasks/taskTree";
import { DUE_TONE, TaskGlyph, TaskSubject } from "../tasks/TaskMarks";
import { STATUS_LABELS, type GroupMark, type ProjectStatus } from "./projectGroups";

const QUIET = "text-[11px] text-muted-foreground/50";

/** In the task glyphs' language: in progress for Active, the done check for
 *  Complete; Archived takes the archive box the band uses. */
export function ProjectStatusGlyph({ status, size = 13 }: { status: ProjectStatus; size?: number }) {
  if (status === "archived") return <Archive size={size} className="shrink-0 text-muted-foreground" />;
  return <TaskGlyph variant={status === "complete" ? "done" : "doing"} size={size} />;
}

/** What a Projects list band draws before its label. */
export function ProjectGroupMark({ mark }: { mark: GroupMark }) {
  switch (mark.kind) {
    case "subject": return <TaskSubject code={mark.code} />;
    case "personal": return <User size={16} weight="fill" aria-hidden className="shrink-0 text-muted-foreground" />;
    case "status": return <ProjectStatusGlyph status={mark.status} size={16} />;
    case "month": return <CalendarBlank size={16} weight="fill" aria-hidden className="shrink-0 text-muted-foreground" />;
    case "none": return null;
  }
}

export function ProjectStatusCell({ status }: { status: ProjectStatus }) {
  return <span className="flex min-w-0 items-center gap-1.5 text-xs text-foreground">
    <ProjectStatusGlyph status={status} />
    <span className={cn("truncate", status === "archived" && "text-muted-foreground")}>{STATUS_LABELS[status]}</span>
  </span>;
}

/** A 16px ring, the percentage and `done/total`; a project with no tasks shows a dash. */
export function ProjectProgressCell({ progress }: { progress: SubtaskProgress }) {
  const { done, total, pct } = progress;
  if (total === 0) return <span className={QUIET}>—</span>;
  return <span title={`${done} of ${total} tasks done`} className="flex min-w-0 items-center gap-1.5 text-xs tabular-nums">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className={cn("shrink-0", done === total ? "text-success" : "text-brand")}>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" className="text-muted-foreground/25" />
      {pct > 0 && <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" pathLength="100"
        strokeDasharray={`${pct} 100`} strokeLinecap="round" transform="rotate(-90 8 8)" />}
    </svg>
    <span className="w-9 text-foreground">{pct}%</span>
    <span className="text-muted-foreground">{done}/{total}</span>
  </span>;
}

/** Red past due, amber within a week, plain after; `quiet` (a finished or
 *  archived project) drops the urgency colours. */
export function ProjectDueCell({ dueAt, now, quiet = false }: { dueAt: string | null; now: Date; quiet?: boolean }) {
  const ms = sqliteUtcToMs(dueAt);
  if (ms == null) return <span className={QUIET}>—</span>;
  const { text, tone } = dueLabel(ms, now);
  return <span title={fmtFullStamp(ms)} className={cn("flex min-w-0 items-center gap-1.5 text-xs",
    quiet ? "text-muted-foreground" : DUE_TONE[tone])}>
    <CalendarBlank size={13} className="shrink-0" />
    <span className="truncate">{text}</span>
  </span>;
}
