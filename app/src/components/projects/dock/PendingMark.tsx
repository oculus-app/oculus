import type { ReactNode } from "react";
import { ArrowRight, Check, Trash } from "@phosphor-icons/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fieldLabel } from "@/components/markdown/openui/proposals/Fields";
import { dueLabel } from "@/lib/format/dueLabel";
import { sqliteUtcToMs } from "@/lib/format/format";
import { boardOf } from "@/lib/planning/projects/columns";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";
import type { PendingChange } from "./pendingChange";
import { usePendingChange } from "./usePendingChange";

/** A stored date's instant; a date-only day is its local midnight. */
function instant(value: string): number | null {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : sqliteUtcToMs(value) ?? null;
}

/** The mark's words: "16 Dec", "Done", "+Assignment", a struck removed tag,
 *  a field's name for anything else. */
export function markParts(change: PendingChange, columns: { id: string; name: string }[], now: Date): ReactNode[] {
  if (change.kind === "delete") return ["Delete"];
  if (change.kind === "subtasks") return [`+${change.count} ${change.count === 1 ? "subtask" : "subtasks"}`];
  const ms = typeof change.due === "string" ? instant(change.due) : null;
  return [
    change.due !== undefined && (ms != null ? dueLabel(ms, now, { time: false }).text : "No due date"),
    change.column != null && (columns.find((c) => c.id === change.column)?.name ?? change.column),
    ...change.added.map((t) => `+${t}`),
    ...change.removed.map((t) => <span key={`-${t}`} className="line-through decoration-current/60">{t}</span>),
    ...change.other.map(fieldLabel),
  ].filter((part) => part !== false);
}

/**
 * A row's mark while a card in the dock's thread would change its task: an
 * 18px pill after the title, dashed while it waits ("→ 16 Dec · +Assignment"),
 * solid with a check once applied, until the next send or minimise. It sits
 * by the title, since the dock can cover the Due column, and gives way only
 * after the title has truncated to nothing. docs/projects.md, "Marks on the rows".
 */
export function PendingMark({ task, project, tagById, now, className }: {
  task: DbTaskWithProject;
  project: Pick<DbProject, "columns"> | null;
  tagById: Map<number, DbTaskTag>;
  now: Date;
  className?: string;
}) {
  // In the order Apply reads them (tag position, then id), so a card's `from`
  // compares as Apply will compare it.
  const known = task.tag_ids.map((id) => tagById.get(id));
  const tags = known.every((tag): tag is DbTaskTag => tag != null)
    ? known.sort((a, b) => a.position - b.position || a.id - b.id).map((tag) => tag.name)
    : null;
  const change = usePendingChange({ task, tags });
  if (!change) return null;
  const parts = markParts(change, boardOf(project), now);
  const deleting = change.kind === "delete";
  const Lead = change.applied ? Check : deleting ? Trash : ArrowRight;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-pending-mark={change.applied ? "applied" : "waiting"}
          className={cn(
            "relative z-[1] inline-flex h-[18px] min-w-0 shrink-[0.01] items-center gap-1 overflow-hidden rounded-full border px-1.5 text-[11px] leading-none whitespace-nowrap tabular-nums",
            deleting ? "border-dashed border-destructive/55 text-destructive" : "text-brand",
            !deleting && (change.applied ? "border-transparent bg-brand-muted" : "border-dashed border-brand/55"),
            className,
          )}
        >
          <Lead size={10} weight="bold" className="shrink-0" />
          {parts.flatMap((part, i) => [
            ...(i ? [<span key={`s${i}`} aria-hidden className="opacity-50">·</span>] : []),
            <span key={i} className="shrink-0">{part}</span>,
          ])}
        </span>
      </TooltipTrigger>
      <TooltipContent>{change.applied ? "Changed from the chat. Undo is on its card" : "Waiting for you to apply it in the chat"}</TooltipContent>
    </Tooltip>
  );
}
