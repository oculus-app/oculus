import { useState } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  calTone,
  eventColor,
  fmtEventTime,
  isPast,
  minutesFromMidnight,
  type CalEvent,
  type CalKind,
} from "@/lib/planning/calendar";
import { sameDay } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import { EventMark } from "./EventMark";
import { EventSubjectIcon } from "./EventSubjectIcon";
import { PageGlide } from "@/components/ui/layout/PageGlide";
import { EventCard } from "./EventCard";

const NOUN_ORDER: CalKind[] = ["due", "task", "note", "class", "lecture", "external"];

const NOUN: Record<CalKind, [string, string]> = {
  due: ["deadline", "deadlines"],
  task: ["task", "tasks"],
  note: ["note", "notes"],
  class: ["class", "classes"],
  lecture: ["recording", "recordings"],
  external: ["calendar event", "calendar events"],
};

/** Where an item comes from: "Canvas deadline", the task's project, "Note"… */
export function sourceLabel(e: CalEvent): string {
  if (e.kind === "due") return e.localId != null ? "Deadline" : "Canvas deadline";
  if (e.kind === "task") return e.projectName ?? "Task";
  if (e.kind === "note") return "Note";
  if (e.kind === "lecture") return "Recording";
  if (e.kind === "external") return "Imported";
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
 * one row per item. A row opens its `EventCard` in the same popover, with a
 * way back to the list, as the chat settings menu does (`PageGlide`: the
 * popover eases to each page's size and the page slides in). `onClose`
 * closes the popover that holds it, which should be `w-auto p-0`.
 */
export function FoldedList({
  events,
  today,
  colors,
  title,
  onClose,
}: {
  events: CalEvent[];
  today: Date;
  colors: Map<number, string>;
  title?: string;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<CalEvent | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  if (events.length === 0) return null;
  const open = (e: CalEvent | null) => {
    setLeft(shown?.id ?? null);
    setShown(e);
    setMoved(true);
  };
  return (
    <PageGlide page={shown?.id ?? "list"} slide={moved} from={shown ? "right" : "left"}>
      <div className="w-80">
        {shown ? (
          <>
            <button
              type="button"
              autoFocus
              onClick={() => open(null)}
              className="flex w-full items-center gap-1.5 border-b border-border-subtle px-3 py-2 text-left text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:bg-accent"
            >
              <CaretLeft size={11} className="shrink-0" />
              <span className="tabular-nums">{foldSummary(events)}</span>
            </button>
            <EventCard event={shown} onClose={onClose} />
          </>
        ) : (
          <FoldedRows events={events} today={today} colors={colors} title={title} left={left} onOpen={open} />
        )}
      </div>
    </PageGlide>
  );
}

/** The list page: the header and one row per item; the row the student
 *  came back from takes focus. */
function FoldedRows({
  events,
  today,
  colors,
  title,
  left,
  onOpen,
}: {
  events: CalEvent[];
  today: Date;
  colors: Map<number, string>;
  title?: string;
  left: string | null;
  onOpen: (e: CalEvent) => void;
}) {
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
          const t = calTone(eventColor(e, colors), gone);
          return (
            <button
              key={e.id}
              type="button"
              autoFocus={e.id === left}
              onClick={() => onOpen(e)}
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
                  <EventSubjectIcon event={e} size={11} />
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
          );
        })}
      </div>
    </div>
  );
}
