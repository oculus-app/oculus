import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowsClockwise, Plus } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { PageToolbar } from "@/components/ui/layout/PageToolbar";
import { PageHeader, PaneTrail } from "@/components/tabs/PaneHeader";
import { cn } from "@/lib/utils";
import { getSubjects, listExternalCalendars } from "@/lib/db";
import {
  CALENDAR_UPDATED_EVENT,
  CAL_DISPLAY_KEY,
  CAL_VIEWS,
  EXTERNAL_SUBJECT,
  VIEW_NAV,
  calendarTagColor,
  eventSubjectShown,
  filterSubjects,
  layerShown,
  loadCalendar,
  pastCodes,
  readCalDisplay,
  subjectKey,
  syncCalendar,
  syncCalendars,
  useCalendarColors,
  useCalendarSyncStore,
  writeCalDisplay,
  type CalEvent,
  type CalSubjectFilter,
} from "@/lib/planning/calendar";
import { PROJECTS_UPDATED_EVENT } from "@/lib/planning/projects";
import { newEvent } from "@/stores/planning/eventEditorStore";
import { MonthView } from "@/components/calendar/MonthView";
import { WeekView } from "@/components/calendar/WeekView";
import { DayView } from "@/components/calendar/DayView";
import { AgendaView } from "@/components/calendar/AgendaView";
import { CalendarPeriod } from "@/components/calendar/toolbar/CalendarPeriod";
import { CalendarFilterChips, CalendarFilterMenu, type CalFilterScope } from "@/components/calendar/toolbar/CalendarFilter";
import { CalendarDisplayMenu, type DisplayCalendar } from "@/components/calendar/toolbar/CalendarDisplay";
import { useToolbarMenus } from "@/components/projects/tasks/useToolbarMenus";
import { useSubjects } from "@/hooks/data/useSubjects";
import { useWindowEvent } from "@/hooks/backend/useEvents";
import { useStoredState } from "@/hooks/ui/useStoredState";
import { useNow } from "@/hooks/ui/useNow";

/**
 * Classes, deadlines, recordings, notes and task due dates across every
 * subject. Rows come from Canvas's calendar API during a sync
 * (`app/src-tauri/src/sources/calendar/`); refresh re-runs that fetch without
 * a full scrape. Under the header, one toolbar: the period and its arrows,
 * then the views, Filter (subjects) and Display (view, layers, 24 hours),
 * all kept in one stored object (`lib/planning/calendar/display.ts`).
 */
export default function CalendarPage() {
  const [display, setDisplay] = useStoredState(CAL_DISPLAY_KEY, readCalDisplay, writeCalDisplay);
  const menus = useToolbarMenus();
  const [anchor, setAnchor] = useState(() => new Date());
  const [events, setEvents] = useState<CalEvent[] | null>(null);
  const [calendars, setCalendars] = useState<DisplayCalendar[]>([]);
  const [fetching, setFetching] = useState(false);
  // A calendar sync started anywhere (Settings, the automatic triggers) spins
  // Refresh too, and a press while one runs starts nothing.
  const syncing = useCalendarSyncStore((s) => s.syncing);
  const refreshing = fetching || syncing;
  const [error, setError] = useState<string | null>(null);
  const today = useNow();

  const reload = useCallback(() => {
    loadCalendar()
      .then(setEvents)
      .catch((e) => {
        console.error(e);
        setEvents([]);
      });
    // Display lists every imported calendar, including one with no events yet.
    listExternalCalendars()
      .then((rows) =>
        setCalendars(
          rows
            .filter((c) => c.role === "import")
            .map((c) => ({ id: c.id, name: c.name, color: calendarTagColor(c.color) })),
        ),
      )
      .catch(console.error);
  }, []);

  // A sync raises CALENDAR_UPDATED_EVENT; tasks are read live from
  // `project_tasks`, so every project write (PROJECTS_UPDATED_EVENT) reloads too.
  useEffect(reload, [reload]);
  useWindowEvent([CALENDAR_UPDATED_EVENT, PROJECTS_UPDATED_EVENT], reload);

  // Also seeds term-distinct automatic colours when Calendar opens directly.
  // Colours are keyed off every event, not the shown ones, so hiding a
  // subject or a layer never recolours the rest.
  const { subjects, loading: subjectsLoading } = useSubjects();
  const colors = useCalendarColors(events ?? []);
  const codeById = useMemo(() => new Map(subjects.map((s) => [s.id, s.code])), [subjects]);
  const past = useMemo(() => pastCodes(subjects), [subjects]);

  const layered = useMemo(() => (events ?? []).filter((e) => layerShown(e, display)), [events, display]);
  const shown = useMemo(
    () => layered.filter((e) => eventSubjectShown(e, display.filter, past, codeById)),
    [layered, codeById, display.filter, past],
  );

  const nav = VIEW_NAV[display.view];
  const dayKey = today.toDateString();
  // Filter's hints count each subject's events in the period on screen,
  // before the subject filter, so a hidden subject still says what it holds.
  const scope = useMemo<CalFilterScope>(() => {
    const [from, to] = nav.range(anchor, new Date(dayKey));
    const counts = new Map<string, number>();
    for (const e of layered) {
      const t = e.start.getTime();
      if (t < from || (to != null && t >= to) || e.subjectId === EXTERNAL_SUBJECT) continue;
      const key = subjectKey(e, codeById);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { listed: filterSubjects(events ?? [], subjects, display.filter), counts };
  }, [nav, anchor, dayKey, layered, codeById, events, subjects, display.filter]);

  /** Re-fetch the selected subjects' calendars, then the other calendars
   *  (`syncCalendars`); failures are collected so one can't cost the rest. */
  const refresh = () => {
    if (refreshing) return;
    setFetching(true);
    setError(null);
    void (async () => {
      const failures: string[] = [];
      try {
        const selected = (await getSubjects()).filter((s) => s.selected);
        for (const s of selected) {
          try {
            await syncCalendar(s.id);
          } catch (e) {
            failures.push(`${s.code}: ${e}`);
          }
        }
      } catch (e) {
        failures.push(String(e));
      }
      failures.push(...(await syncCalendars("all")));
      if (failures.length > 0) setError(failures[0]);
      reload();
      setFetching(false);
    })();
  };

  const setFilter = (filter: CalSubjectFilter) => setDisplay((d) => ({ ...d, filter }));
  const openDay = (day: Date) => {
    setAnchor(day);
    setDisplay((d) => ({ ...d, view: "day" }));
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader>
        <PaneTrail title="Calendar" />
      </PageHeader>

      <PageToolbar
        stack="wide"
        label="Calendar controls"
        lead={
          <CalendarPeriod
            period={nav.period(anchor)}
            onToday={() => setAnchor(new Date())}
            onStep={nav.step && ((dir) => setAnchor((a) => nav.step!(a, dir)))}
          />
        }
        end={
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={refresh}
                  disabled={refreshing}
                  aria-label="Refresh calendars"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <ArrowsClockwise size={14} className={cn(refreshing && "animate-spin")} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Refresh calendars</TooltipContent>
            </Tooltip>
            {/* Creates on the day in view, not today. */}
            <Button size="sm" className="shrink-0" onClick={() => newEvent(anchor)}>
              <Plus size={13} weight="bold" />
              New event
            </Button>
          </>
        }
        chips={
          <>
            <CalendarFilterChips filter={display.filter} onChange={setFilter} scope={scope} />
            {error && <p className="px-5 pb-2 text-[11px] text-destructive">{error}</p>}
          </>
        }
      >
        <PillTabs tabs={CAL_VIEWS} value={display.view} onChange={(view) => setDisplay((d) => ({ ...d, view }))} />
        <CalendarFilterMenu filter={display.filter} onChange={setFilter} scope={scope} {...menus.filter} />
        <CalendarDisplayMenu display={display} calendars={calendars} onChange={setDisplay} {...menus.display} />
      </PageToolbar>

      <div className="min-h-0 flex-1 border-t border-border-subtle">
        {events == null || subjectsLoading ? (
          <div className="space-y-2 px-6 py-6">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : events.length === 0 ? (
          <Empty refreshing={refreshing} onRefresh={refresh} />
        ) : display.view === "month" ? (
          <MonthView month={anchor} events={shown} colors={colors} onOpenDay={openDay} />
        ) : display.view === "week" ? (
          <WeekView anchor={anchor} events={shown} colors={colors} fullDay={display.fullDay} onOpenDay={openDay} />
        ) : display.view === "day" ? (
          <DayView day={anchor} events={shown} colors={colors} fullDay={display.fullDay} />
        ) : (
          <AgendaView events={shown} colors={colors} />
        )}
      </div>
    </div>
  );
}

function Empty({
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="max-w-md text-sm text-muted-foreground">
        Nothing on the calendar yet. Class times and due dates come from Canvas
        during a sync — fetch them now without a full scrape.
      </p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onRefresh} disabled={refreshing}>
          <ArrowsClockwise size={13} className={cn(refreshing && "animate-spin")} />
          Fetch from Canvas
        </Button>
        <Button variant="ghost" size="sm" onClick={() => newEvent()}>
          <Plus size={13} />
          Add your own
        </Button>
      </div>
      <p className="max-w-md text-[11px] text-muted-foreground/70">
        A subject only appears here if its staff publish events to the Canvas
        calendar. Where they don't, Oculus falls back to the Echo360 lecture
        recordings it has already synced.
      </p>
    </div>
  );
}
