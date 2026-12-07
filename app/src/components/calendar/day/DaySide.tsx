import { useMemo, useRef, useState, type ReactNode } from "react";
import { CaretDown, MapPin } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import {
  dayLists,
  fmtEventTime,
  fmtUntil,
  shortLocation,
  type CalEvent,
  type CalKind,
} from "@/lib/planning/calendar";
import { displayLocale } from "@/lib/format/locale";
import { sameDay } from "@/lib/format/format";
import { Button } from "@/components/ui/button";
import { EventPopover } from "@/components/calendar/EventPopover";
import { EventSubjectIcon } from "@/components/calendar/EventSubjectIcon";
import { foldSummary } from "@/components/calendar/FoldedList";
import { DaySideRow } from "./DaySideRow";

/** The count line names classes first, then what is due, then notes. */
const COUNT_ORDER: readonly CalKind[] = ["class", "lecture", "due", "task", "note", "external"];

/**
 * What one day holds, in words: Up next (today only), the day's deadlines and
 * tasks, its notes and its events from other calendars with full titles, then
 * the next few deadlines after it.
 * A plain `day` + `events` (the calendar as filtered on screen) so the planner
 * can place or share it. Narrow, it sits under the grid folded to its header
 * (`.cal-day` in `styles/calendar.css`); the caret shows only there.
 */
export function DaySide({ day, events, colors, now }: {
  day: Date;
  events: CalEvent[];
  colors: Map<number, string>;
  /** The minute clock, passed down so the rows run no timers of their own. */
  now: Date;
}) {
  const lists = useMemo(() => dayLists(day, events, now), [day, events, now]);
  const [open, setOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  useScrollFade(scroller, "y");

  return (
    <aside aria-label="This day" data-open={open || undefined} className="cal-day-side flex min-h-0 flex-col">
      <div className="flex items-start gap-2 border-b border-border-subtle px-4 pt-3 pb-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[13px] font-semibold text-foreground">
            {day.toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <p className="mt-0.5 text-[11.5px] tabular-nums text-muted-foreground">
            {foldSummary([...lists.classes, ...lists.due, ...lists.notes, ...lists.external], COUNT_ORDER) || "Nothing on"}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="cal-day-fold -mr-2 text-muted-foreground hover:text-foreground"
          aria-expanded={open}
          aria-label={open ? "Hide the day's lists" : "Show the day's lists"}
          onClick={() => setOpen((o) => !o)}
        >
          <CaretDown size={13} className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      </div>

      <div ref={scroller} className="cal-day-lists min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {sameDay(day, now) && lists.classes.length > 0 && (
          <Section title="Up next">
            {lists.upNext ? <UpNext event={lists.upNext} now={now} /> : <Empty>No more classes today</Empty>}
          </Section>
        )}
        <Section title="Due">
          {lists.due.length > 0 ? (
            lists.due.map((e) => <DaySideRow key={e.id} event={e} colors={colors} now={now} when={fmtEventTime(e)} />)
          ) : (
            <Empty>Nothing due</Empty>
          )}
        </Section>
        {lists.notes.length > 0 && (
          <Section title="Notes">
            {lists.notes.map((e) => (
              <DaySideRow key={e.id} event={e} colors={colors} now={now} when={fmtEventTime(e)} />
            ))}
          </Section>
        )}
        {lists.external.length > 0 && (
          <Section title="Other calendars">
            {/* The start alone: a range wraps in the time column. */}
            {lists.external.map((e) => (
              <DaySideRow key={e.id} event={e} colors={colors} now={now} when={fmtEventTime(e).split("–")[0]} />
            ))}
          </Section>
        )}
        {lists.after.length > 0 && (
          <Section title="After this day">
            {lists.after.map((e) => (
              <DaySideRow key={e.id} event={e} colors={colors} now={now} when={afterDate(e.start, day)} />
            ))}
          </Section>
        )}
      </div>
    </aside>
  );
}

/** "Fri 16", with the month once it is more than a week on. */
function afterDate(d: Date, day: Date): string {
  const far = d.getTime() - day.getTime() > 7 * 86_400_000;
  return d.toLocaleDateString(displayLocale, { weekday: "short", day: "numeric", ...(far ? { month: "short" } : {}) });
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pt-3">
      <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1 text-[12px] text-muted-foreground">{children}</p>;
}

/** The next class: its subject and title, when it starts, and where. */
function UpNext({ event: e, now }: { event: CalEvent; now: Date }) {
  return (
    <EventPopover event={e}>
      <button
        type="button"
        data-up-next={e.id}
        className="w-full rounded-lg border border-border-subtle bg-surface/50 px-2.5 py-2 text-left transition-colors hover:bg-surface"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-foreground">
          <EventSubjectIcon event={e} size={12} personalClassName="text-muted-foreground" />
          <span className="min-w-0 truncate">{e.title}</span>
        </span>
        <span className="mt-0.5 block text-[11.5px] tabular-nums text-muted-foreground">
          {fmtEventTime(e)} · in {fmtUntil(e.start, now)}
        </span>
        {e.location && (
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11.5px] text-muted-foreground">
            <MapPin size={11} className="shrink-0" />
            <span className="truncate">{shortLocation(e.location)}</span>
          </span>
        )}
      </button>
    </EventPopover>
  );
}
