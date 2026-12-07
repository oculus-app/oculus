import { useNow } from "@/hooks/ui/useNow";
import { eventColor, upcomingDay, upcomingEvents, type CalEvent } from "@/lib/planning/calendar";
import { sameDay } from "@/lib/format/format";
import { EventRow } from "./EventRow";
import { ListCard } from "@/components/ui/layout/PageParts";
import { displayLocale } from "@/lib/format/locale";

/** Everything in progress or ahead, grouped by day. Past events are left to month and week. */
export function AgendaView({
  events,
  colors,
}: {
  events: CalEvent[];
  colors: Map<number, string>;
}) {
  const now = useNow();
  const upcoming = upcomingEvents(events, now);

  if (upcoming.length === 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-xs text-muted-foreground">Nothing scheduled ahead.</p>
      </div>
    );
  }

  const days: { day: Date; items: CalEvent[] }[] = [];
  for (const e of upcoming) {
    const last = days[days.length - 1];
    const day = upcomingDay(e, now);
    if (last && sameDay(last.day, day)) last.items.push(e);
    else days.push({ day, items: [e] });
  }

  return (
    <div className="page-scroll">
      <div className="mx-auto max-w-3xl px-6 py-5 space-y-5">
        {days.map(({ day, items }) => (
          <section key={day.toDateString()}>
            <h2 className="mb-2 px-0.5 text-[13px] font-semibold text-foreground">
              {day.toLocaleDateString(displayLocale, {
                weekday: "long",
                day: "numeric",
                month: "short",
              })}
              {sameDay(day, now) && " · Today"}
            </h2>
            <ListCard>
              {items.map((e) => (
                <EventRow
                  key={e.id}
                  event={e}
                  color={eventColor(e, colors) ?? ""}
                  now={now}
                />
              ))}
            </ListCard>
          </section>
        ))}
      </div>
    </div>
  );
}
