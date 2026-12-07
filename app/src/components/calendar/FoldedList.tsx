import { CaretRight, User } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  calTone,
  fmtEventTime,
  isPast,
  minutesFromMidnight,
  NO_SUBJECT,
  type CalEvent,
  type CalKind,
} from "@/lib/planning/calendar";
import { sameDay } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { EventMark } from "./EventMark";
import { EventPopover } from "./EventPopover";

const NOUN_ORDER: CalKind[] = ["due", "task", "note", "class", "lecture"];

const NOUN: Record<CalKind, [string, string]> = {
  due: ["deadline", "deadlines"],
  task: ["task", "tasks"],
  note: ["note", "notes"],
  class: ["class", "classes"],
  lecture: ["recording", "recordings"],
};

/** Where an item comes from: "Canvas deadline", the task's project, "Note"… */
export function sourceLabel(e: CalEvent): string {
  if (e.kind === "due") return e.localId != null ? "Deadline" : "Canvas deadline";
  if (e.kind === "task") return e.projectName ?? "Task";
  if (e.kind === "note") return "Note";
  if (e.kind === "lecture") return "Recording";
  return "Class";
}

/** "1 deadline · 4 tasks": what a folded list holds, loudest first, or in
 *  `order` (the Day view counts classes first). */
export function foldSummary(events: CalEvent[], order: readonly CalKind[] = NOUN_ORDER): string {
  const counts = new Map<CalKind, number>();
  for (const e of events) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  return order.filter((k) => counts.has(k))
    .map((kind) => {
      const n = counts.get(kind)!;
      return `${n} ${NOUN[kind][n === 1 ? 0 : 1]}`;
    })
    .join(" · ");
}

/**
 * The list behind a folded calendar marker (week grid, strip, or month "+N"):
 * the day (and shared minute, when all items share one), a kind summary, and
 * one row per item that opens its `EventPopover`.
 */
export function FoldedList({
  events,
  today,
  colors,
  title,
}: {
  events: CalEvent[];
  today: Date;
  colors: Map<number, string>;
  title?: string;
}) {
  if (events.length === 0) return null;
  const lead = events[0];
  const leadMin = minutesFromMidnight(lead.start);
  const sameMinute =
    !lead.allDay &&
    events.every(
      (e) =>
        !e.allDay &&
        sameDay(e.start, lead.start) &&
        minutesFromMidnight(e.start) === leadMin,
    );

  const showSharedTime = sameMinute && !title;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 border-b border-border-subtle px-3.5 pt-3 pb-2.5">
        <p className="shrink-0 text-[13px] font-medium text-foreground">
          {title ?? (
            <>
              {lead.start.toLocaleDateString(displayLocale, {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}
              {sameMinute && (
                <span className="tabular-nums text-muted-foreground">
                  {" · "}
                  {fmtEventTime(lead)}
                </span>
              )}
            </>
          )}
        </p>
        <span className="text-right text-[11px] tabular-nums text-muted-foreground">
          {foldSummary(events)}
        </span>
      </div>

      <div className="max-h-72 overflow-y-auto p-1">
        {events.map((e) => {
          const gone = isPast(e, today);
          const t = calTone(colors.get(e.subjectId), gone);
          return (
            <EventPopover key={e.id} event={e}>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
              >
                <span
                  data-gone={t["data-gone"]}
                  className={cn("inline-flex shrink-0", t.className)}
                  style={t.style}
                >
                  <EventMark kind={e.kind} color="var(--tone-bar)" size={12} />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block truncate text-[12.5px]",
                      e.kind === "due" && "font-medium",
                      gone ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {e.title}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                    {e.subjectId === NO_SUBJECT ? (
                      <User size={11} className="shrink-0" />
                    ) : (
                      <SubjectIcon code={e.subjectCode} size={11} className="shrink-0" />
                    )}
                    <span className="min-w-0 truncate">
                      {e.subjectCode} · {sourceLabel(e)}
                    </span>
                    {!showSharedTime && (
                      <span className="shrink-0 tabular-nums">· {fmtEventTime(e)}</span>
                    )}
                  </span>
                </span>
                <CaretRight size={11} className="shrink-0 text-muted-foreground" />
              </button>
            </EventPopover>
          );
        })}
      </div>
    </div>
  );
}
