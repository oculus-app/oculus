import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useNow } from "@/hooks/ui/useNow";
import {
  foldStripDay,
  groupEventsByDay,
  hourRange,
  isInstant,
  isInstantOnGrid,
  layoutDay,
  type CalEvent,
} from "@/lib/planning/calendar";
import { sameDay, startOfDay } from "@/lib/format/format";
import { EventMark } from "@/components/calendar/EventMark";
import { ClassBlock } from "@/components/calendar/week/ClassBlock";
import {
  DAY_RAIL,
  GUTTER,
  LANE_RESERVE,
  HOUR_PX,
  MIN_GRID_PX,
  STRIP_LABEL,
  type StripKind,
} from "@/components/calendar/week/constants";
import { InstantChip } from "@/components/calendar/week/InstantChip";
import { NowLine } from "@/components/calendar/week/NowLine";
import { PastWash } from "@/components/calendar/week/PastWash";
import { displayLocale } from "@/lib/format/locale";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * The hour grid behind Week (seven columns) and Day (one): classes packed by
 * drawn rectangles, same-minute instants folded, and out-of-range instants
 * collapsed to one line per day in the strip above. With one day there is no
 * day-name row (the toolbar names the day), blocks show their subject icon,
 * and rail chips get a lane of their own beside the classes.
 */
export function TimeGrid({
  days,
  events,
  colors,
  fullDay = false,
  onOpenDay,
}: {
  days: Date[];
  events: CalEvent[];
  colors: Map<number, string>;
  fullDay?: boolean;
  /** Opens a day in the Day view from its number in the header. */
  onOpenDay?: (day: Date) => void;
}) {
  const single = days.length === 1;
  const eventsByDay = useMemo(() => groupEventsByDay(events), [events]);
  const today = useNow();
  const hasToday = days.some((d) => sameDay(d, today));

  const inView = useMemo(
    () => days.flatMap((day) => eventsByDay.get(startOfDay(day).getTime()) ?? []),
    [days, eventsByDay],
  );
  const timed = useMemo(() => inView.filter((e) => !isInstant(e) && !e.allDay), [inView]);
  // The fitted range covers every class; Display's "Show all 24 hours" opens
  // the whole day.
  const fitted = hourRange(timed, hasToday ? today.getHours() : undefined);
  const [fromHour, toHour] = fullDay ? [0, 24] : fitted;
  const hours = Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i);

  // Fitted hours stretch to the foot of the card using layout px (immune to
  // page zoom); 24h keeps HOUR_PX and scrolls.
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useIsomorphicLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () =>
      setRoom(Math.max(0, el.clientHeight - (head.current?.offsetHeight ?? 0)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (head.current) ro.observe(head.current);
    return () => ro.disconnect();
  }, []);
  const hourPx = fullDay
    ? HOUR_PX
    : Math.max(HOUR_PX, Math.floor((room / hours.length) * 4) / 4);
  const gridHeight = (toHour - fromHour) * hourPx;

  // Only the time styling changes each minute; layout recomputes only when
  // events, days, displayed hours or hour height change.
  const laidByDay = useMemo(
    () =>
      days.map((day) =>
        layoutDay(
          eventsByDay.get(startOfDay(day).getTime()) ?? [],
          fromHour,
          gridHeight,
          hourPx,
        ),
      ),
    [days, eventsByDay, fromHour, gridHeight, hourPx],
  );

  const stripDue = useMemo(
    () =>
      inView.filter(
        (e) => (isInstant(e) || e.allDay) && !isInstantOnGrid(e, fromHour, toHour),
      ),
    [inView, fromHour, toHour],
  );
  const stripDueByDay = useMemo(() => groupEventsByDay(stripDue), [stripDue]);
  const hasDue = stripDue.length > 0;
  const onlyAllDay = hasDue && stripDue.every((e) => e.allDay);
  // Named after the loudest layer: "Due" only when a real deadline (or an
  // all-day class) is present.
  const stripKind: StripKind = stripDue.some((e) => e.kind === "due" || !isInstant(e))
    ? "due"
    : stripDue.some((e) => e.kind === "task")
      ? "task"
      : "note";

  // Open two hours above "now" when today is on screen, else at 8am. Keyed on
  // the days, not `today` or `hourPx`, so minute ticks and resizes don't yank scroll.
  const hourPxRef = useRef(hourPx);
  hourPxRef.current = hourPx;
  const daysKey = `${days[0].toDateString()}+${days.length}`;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const focusHour = hasToday ? new Date().getHours() - 2 : 8;
    el.scrollTop = Math.max(0, (focusHour - fromHour) * hourPxRef.current - 8);
  }, [fromHour, daysKey, hasToday, fullDay]);

  const cols = `${GUTTER} repeat(${days.length}, minmax(0, 1fr))`;

  return (
    // One scroller for both axes: headers stick to the top and the hour gutter
    // to the left. Sticky resolves against the nearest scrollport, so nested
    // scrollers would let the gutter slide away with the columns.
    <div ref={scroller} className="h-full overflow-auto">
      <div style={{ minWidth: single ? undefined : MIN_GRID_PX }}>
        {/* Headers and strip stick together, so nothing measures the header row by row. */}
        <div ref={head} className="sticky top-0 z-40 bg-card">
          {!single && (
            <div
              className="grid border-b border-border-subtle"
              style={{ gridTemplateColumns: cols }}
            >
              <div className="sticky left-0 z-10 bg-card" />
              {days.map((d) => {
                const isToday = sameDay(d, today);
                const number = cn(
                  "mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] tabular-nums",
                  isToday ? "bg-primary font-semibold text-primary-foreground" : "text-foreground",
                );
                return (
                  <div key={d.toISOString()} className="px-2 py-1.5 text-center">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {d.toLocaleDateString(displayLocale, { weekday: "short" })}
                    </div>
                    {onOpenDay ? (
                      <button
                        type="button"
                        data-open-day={d.getDate()}
                        aria-label={`Open ${d.toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "long" })}`}
                        onClick={() => onOpenDay(d)}
                        className={cn(number, "transition-colors", !isToday && "hover:bg-accent")}
                      >
                        {d.getDate()}
                      </button>
                    ) : (
                      <div className={number}>{d.getDate()}</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {hasDue && (
            <div
              className="grid border-b border-border-subtle bg-surface/40"
              style={{ gridTemplateColumns: cols }}
            >
              {/* Opaque tint: the strip's pills pass underneath this cell. */}
              <div
                className="sticky left-0 z-10 flex items-center justify-end gap-1 px-2 py-1.5 text-right text-[10px] font-medium text-muted-foreground"
                style={{
                  backgroundColor:
                    "color-mix(in srgb, var(--color-surface) 40%, var(--color-card))",
                }}
              >
                {onlyAllDay ? (
                  "All day"
                ) : (
                  <>
                    <EventMark kind={stripKind} color="currentColor" size={10} />
                    {STRIP_LABEL[stripKind]}
                  </>
                )}
              </div>
              {days.map((d) => {
                const folded = foldStripDay(
                  stripDueByDay.get(startOfDay(d).getTime()) ?? [],
                );
                return (
                  <div
                    key={d.toISOString()}
                    className="min-w-0 border-l border-border-subtle px-1 py-1"
                  >
                    {folded.length > 0 && (
                      <InstantChip
                        events={folded}
                        rail={false}
                        strip
                        today={today}
                        colors={colors}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="relative grid" style={{ gridTemplateColumns: cols }}>
          {/* Above the markers' z-20 so blocks slide under the times. */}
          <div className="sticky left-0 z-30 bg-card">
            {/* The first line sits at the grid's top edge under the header; skip its label so it never clips. */}
            {hours.map((h, i) => (
              <div
                key={h}
                className="relative pr-2 text-right"
                style={{ height: hourPx }}
              >
                {i > 0 && (
                  <span className="absolute -top-1.5 right-2 text-[10px] tabular-nums text-muted-foreground">
                    {`${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`}
                  </span>
                )}
              </div>
            ))}
          </div>

          {days.map((day, dayIndex) => {
            const laid = laidByDay[dayIndex];
            // In Day a rail chip carries its time and title, so it takes a
            // lane beside the classes rather than covering the right of one.
            const lane = single && laid.instants.some((i) => i.rail);
            const blocks = laid.blocks.map((placed) => (
              <ClassBlock
                key={placed.event.id}
                placed={placed}
                today={today}
                colors={colors}
                showIcon={single}
                reserve={lane ? LANE_RESERVE : undefined}
              />
            ));
            return (
              <div
                key={day.toISOString()}
                data-day={day.getDate()}
                className="relative border-l border-border-subtle"
              >
                {hours.map((h) => (
                  <div
                    key={h}
                    className="border-b border-border-subtle/60 last:border-b-0"
                    style={{ height: hourPx }}
                  />
                ))}

                {/* Elapsed time, under the blocks. */}
                <PastWash
                  day={day}
                  now={today}
                  fromHour={fromHour}
                  gridHeight={gridHeight}
                  hourPx={hourPx}
                />

                {sameDay(day, today) && (
                  <NowLine
                    now={today}
                    fromHour={fromHour}
                    toHour={toHour}
                    hourPx={hourPx}
                  />
                )}

                {lane ? (
                  <div
                    data-rail-lane
                    className="absolute inset-y-0 left-0"
                    style={{ right: `calc(${DAY_RAIL} + 2px)` }}
                  >
                    {blocks}
                  </div>
                ) : (
                  blocks
                )}

                {laid.instants.map((placed) => (
                  <InstantChip
                    key={placed.key}
                    events={placed.events}
                    top={placed.top}
                    rail={placed.rail}
                    wide={single}
                    railWidth={DAY_RAIL}
                    today={today}
                    colors={colors}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
