import { User } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { NO_SUBJECT, calTone, isPast, type CalEvent } from "@/lib/planning/calendar";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { EventMark } from "@/components/calendar/EventMark";
import { EventPopover } from "@/components/calendar/EventPopover";
import { sourceLabel } from "@/components/calendar/FoldedList";

/**
 * One deadline, task or note in the Day view's side column: its mark in the
 * subject's colour, `when`, the full title wrapping, then the subject and
 * where it comes from. Opens the same card as the grid's chip.
 */
export function DaySideRow({ event: e, colors, now, when }: {
  event: CalEvent;
  colors: Map<number, string>;
  now: Date;
  when: string;
}) {
  const gone = isPast(e, now);
  const t = calTone(colors.get(e.subjectId), gone);
  return (
    <EventPopover event={e}>
      <button
        type="button"
        data-side-row={e.id}
        className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
      >
        <span data-gone={t["data-gone"]} className={cn("mt-[3px] inline-flex shrink-0", t.className)} style={t.style}>
          <EventMark kind={e.kind} color="var(--tone-bar)" size={11} />
        </span>
        <span className="w-16 shrink-0 pt-px text-[11px] tabular-nums text-muted-foreground">{when}</span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-[12.5px] leading-snug [overflow-wrap:anywhere]",
              gone ? "text-muted-foreground" : "text-foreground",
              e.kind === "due" && "font-medium",
            )}
          >
            {e.title}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
            {e.subjectId === NO_SUBJECT ? (
              <User size={11} className="shrink-0" />
            ) : (
              <SubjectIcon code={e.subjectCode} size={11} className="shrink-0" />
            )}
            <span className="truncate">
              {e.subjectCode} · {sourceLabel(e)}
            </span>
          </span>
        </span>
      </button>
    </EventPopover>
  );
}
