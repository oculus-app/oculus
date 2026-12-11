import { useNavigate } from "react-router-dom";
import { CaretRight } from "@phosphor-icons/react";
import { EventPopover } from "@/components/calendar/EventPopover";
import { KIND_LABEL } from "@/components/calendar/EventRow";
import { EventSubjectIcon } from "@/components/calendar/EventSubjectIcon";
import { Skeleton } from "@/components/ui/skeleton";
import { classesLeftToday, clock, daysUntil } from "@/lib/activity/homeBrief";
import { sameDay } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import { isInstant, isPast, isUpcoming, upcomingDay, type CalEvent } from "@/lib/planning/calendar";
import { cn } from "@/lib/utils";
import { FOCUS, Panel, PanelLink } from "./Panel";

/** Days after today whose first event is named under the list. */
const AHEAD = 2;

/** Within this, the next class's start is counted down in the header. */
const SOON_MIN = 60;

/**
 * Today's calendar rows (classes, deadlines, tasks), each opening its
 * `EventPopover` (`opens="here"`), with the title given two lines; then the
 * first event of each of the next two days that have one. `events` is the
 * page's calendar read; null while it loads.
 */
export function TodayCard({ events, now }: { events: CalEvent[] | null; now: Date }) {
  const navigate = useNavigate();
  const upcoming = (events ?? []).filter((e) => isUpcoming(e, now));
  const today = upcoming.filter((e) => sameDay(upcomingDay(e, now), now));

  const later: CalEvent[] = [];
  for (const e of upcoming) {
    const n = daysUntil(e.start, now);
    if (n < 1 || n > 7) continue;
    if (later.some((l) => sameDay(l.start, e.start))) continue;
    later.push(e);
    if (later.length === AHEAD) break;
  }

  const next = classesLeftToday(events ?? [], now)[0];
  const mins = next ? Math.round((next.start.getTime() - now.getTime()) / 60_000) : null;
  const soon = mins != null && mins > 0 && mins <= SOON_MIN;

  return (
    <Panel
      title="Today"
      action={
        <PanelLink onClick={() => navigate("/calendar")}>
          Calendar
          <CaretRight size={12} />
        </PanelLink>
      }
    >
      {soon && (
        <p className="-mt-2 mb-3 text-[13px] font-medium text-brand">
          Next class in {mins} min
        </p>
      )}
      {events === null && <Skeleton className="h-24 rounded-xl" />}
      {events && today.length === 0 && (
        <p className="py-2 text-[14px] text-muted-foreground">Nothing else on today.</p>
      )}
      {today.length > 0 && (
        <ul className="-mx-3 space-y-0.5">
          {today.map((e) => (
            <li key={e.id}>
              <TodayRow event={e} now={now} />
            </li>
          ))}
        </ul>
      )}
      {later.length > 0 && (
        <ul className="mt-5 space-y-3">
          {later.map((e) => (
            <li key={e.id} className="min-w-0">
              <p className="text-[12px] tabular-nums text-muted-foreground">
                {dayName(e.start, now)}
                {!e.allDay && ` · ${clock(e.start)}`}
              </p>
              <p className="truncate text-[13px] text-foreground">{e.title}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function TodayRow({ event, now }: { event: CalEvent; now: Date }) {
  // Already over: greyed, not dropped, as the calendar's lists do.
  const gone = isPast(event, now);
  const instant = isInstant(event);
  return (
    // Home opens nothing beside itself: the card's links open here or as a tab.
    <EventPopover event={event} opens="here">
      <button
        type="button"
        className={cn(
          "flex w-full gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-surface-raised",
          FOCUS,
        )}
      >
        <span className={cn("w-16 shrink-0 text-[13px] tabular-nums", gone ? "text-muted-foreground" : "text-foreground")}>
          {event.allDay ? "All day" : clock(event.start)}
          {!event.allDay && !instant && event.end && (
            <span className="block text-[12px] text-muted-foreground">{clock(event.end)}</span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("line-clamp-2 text-[14px] leading-snug", gone ? "text-muted-foreground" : "text-foreground")}>
            {event.title}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <EventSubjectIcon event={event} size={12} />
            <span className="truncate">
              {event.subjectCode} · {KIND_LABEL[event.kind]}
            </span>
          </span>
        </span>
      </button>
    </EventPopover>
  );
}

/** "Tomorrow", else "Sat 12 Dec". */
function dayName(d: Date, now: Date): string {
  if (daysUntil(d, now) === 1) return "Tomorrow";
  return d.toLocaleDateString(displayLocale, { weekday: "short", day: "numeric", month: "short" });
}
