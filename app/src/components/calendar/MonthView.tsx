import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useNow } from "@/hooks/ui/useNow";
import {
  byLoudness,
  calTone,
  eventColor,
  foldMonthDay,
  groupEventsByDay,
  instantFill,
  isInstant,
  isPast,
  monthGrid,
  weekDays,
  type CalEvent,
} from "@/lib/planning/calendar";
import { sameDay, startOfDay } from "@/lib/format/format";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { EventMark } from "./EventMark";
import { EventPopover } from "./EventPopover";
import { FoldedList } from "./FoldedList";
import { displayLocale } from "@/lib/format/locale";

/** Short day names in week order, from Monday (`WEEK_START`). */
const WEEKDAYS = weekDays(new Date()).map((d) =>
  d.toLocaleDateString(displayLocale, { weekday: "short" }),
);

/** A cell's fixed furniture (px): `pt-1`, the 20px date line, and `gap-0.5`. */
const CELL_HEADER_PX = 26;
/** One chip: a 16px line inside `py-px`, plus the `gap-0.5` above it. */
const CHIP_PX = 20;
/** Chips per cell before "+N more", until the grid has been measured. */
const VISIBLE_FALLBACK = 4;

export function MonthView({
  month,
  events,
  colors,
  onOpenDay,
}: {
  month: Date;
  events: CalEvent[];
  colors: Map<number, string>;
  /** Opens a day in the Day view from its number. */
  onOpenDay?: (day: Date) => void;
}) {
  const weeks = useMemo(() => monthGrid(month), [month]);
  const eventsByDay = useMemo(() => {
    const map = groupEventsByDay(events);
    for (const list of map.values()) {
      list.sort((a, b) => a.start.getTime() - b.start.getTime() || byLoudness(a, b));
    }
    return map;
  }, [events]);
  const today = useNow();

  // Chips a cell can hold, measured; rows are equal so one height serves all.
  // The observer tracks resize, zoom and the side panel.
  const body = useRef<HTMLDivElement>(null);
  const [rowH, setRowH] = useState(0);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setRowH(el.clientHeight / weeks.length);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [weeks.length]);

  const capacity =
    rowH > 0
      ? Math.max(1, Math.floor((rowH - CELL_HEADER_PX) / CHIP_PX))
      : VISIBLE_FALLBACK;

  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-7 border-b border-border-subtle">
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
          >
            {d}
          </div>
        ))}
      </div>

      {/* Six equal rows, so paging months never jumps the page. */}
      <div ref={body} className="grid flex-1 min-h-0 grid-rows-6">
        {weeks.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 border-b border-border-subtle last:border-b-0">
            {week.map((day) => {
              const inMonth = day.getMonth() === month.getMonth();
              const dayEvents = eventsByDay.get(startOfDay(day).getTime()) ?? [];
              const chips = foldMonthDay(dayEvents);
              const isToday = sameDay(day, today);
              const visible =
                chips.length > capacity ? Math.max(1, capacity - 1) : capacity;
              const hidden = chips
                .slice(visible)
                .reduce((sum, chip) => sum + chip.events.length, 0);
              return (
                <div
                  key={day.toISOString()}
                  className={cn(
                    "min-w-0 border-r border-border-subtle last:border-r-0 px-1 pt-1 pb-0.5 overflow-hidden flex flex-col gap-0.5",
                    !inMonth && "bg-surface/40",
                  )}
                >
                  <div className="flex items-center">
                    <button
                      type="button"
                      data-open-day={day.getDate()}
                      disabled={!onOpenDay}
                      aria-label={`Open ${day.toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "long" })}`}
                      onClick={() => onOpenDay?.(day)}
                      className={cn(
                        "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] leading-5 tabular-nums transition-colors",
                        isToday
                          ? "bg-primary font-semibold text-primary-foreground"
                          : cn(
                              "enabled:hover:bg-accent",
                              inMonth ? "text-foreground" : "text-muted-foreground/50",
                            ),
                      )}
                    >
                      {day.getDate()}
                    </button>
                  </div>

                  {/* "+N more" takes one chip's slot; it is shorter, so it fits. */}
                  {chips.slice(0, visible).map((chip) => (
                    <Chip
                      key={chip.key}
                      events={chip.events}
                      colors={colors}
                      today={today}
                    />
                  ))}

                  {hidden > 0 && (
                    <MoreLink
                      events={dayEvents}
                      colors={colors}
                      hidden={hidden}
                      now={today}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** "11a" — minutes only when not on the hour; a month cell fits one word. */
function chipTime(d: Date): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`}${h < 12 ? "a" : "p"}`;
}

function Chip({
  events,
  colors,
  today,
}: {
  events: CalEvent[];
  colors: Map<number, string>;
  today: Date;
}) {
  const [open, setOpen] = useState(false);
  const lead = events[0];
  const more = events.length - 1;
  // Instants share Week's tinted chip treatment; spans stay flat so deadlines stand out.
  const instant = isInstant(lead);
  const gone = events.every((e) => isPast(e, today));
  const t = calTone(eventColor(lead, colors), gone);

  const chip = (
    <button
      type="button"
      data-gone={t["data-gone"]}
      className={cn(
        t.className,
        "group flex w-full min-w-0 items-center gap-1 rounded-[3px] px-1 py-px text-left transition-colors",
        instant
          ? "border-l-2 font-medium hover:brightness-95 dark:hover:brightness-125"
          : "hover:bg-surface",
      )}
      style={{
        ...t.style,
        ...(instant
          ? {
              borderLeftColor: "var(--tone-bar)",
              backgroundColor: instantFill(lead),
            }
          : undefined),
      }}
    >
      <EventMark kind={lead.kind} color="var(--tone-bar)" size={9} />
      {!lead.allDay && (
        <span
          className={cn(
            "shrink-0 text-[10px] tabular-nums leading-4",
            gone ? "text-muted-foreground/60" : "text-muted-foreground",
          )}
        >
          {chipTime(lead.start)}
        </span>
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-[10.5px] leading-4",
          gone ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {lead.title}
      </span>
      {more > 0 && (
        <span className="shrink-0 rounded-full bg-foreground/10 px-1 text-[9.5px] font-semibold tabular-nums leading-[14px] text-foreground">
          +{more}
        </span>
      )}
    </button>
  );

  if (more === 0) {
    return <EventPopover event={lead}>{chip}</EventPopover>;
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{chip}</PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-auto overflow-hidden p-0">
        <FoldedList events={events} today={today} colors={colors} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** "+2 more" — the day's full list in the same `FoldedList` Week opens. */
function MoreLink({
  events,
  colors,
  hidden,
  now,
}: {
  events: CalEvent[];
  colors: Map<number, string>;
  hidden: number;
  now: Date;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="px-1 text-left text-[10px] text-muted-foreground hover:text-foreground"
        >
          +{hidden} more
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-auto overflow-hidden p-0">
        <FoldedList events={events} today={now} colors={colors} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
