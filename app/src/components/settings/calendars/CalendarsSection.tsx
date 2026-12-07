import { useCallback, useEffect, useState } from "react";
import { settingsSectionId } from "@/components/settings/shared/section";
import { useWindowEvent } from "@/hooks/backend/useEvents";
import {
  deleteExternalCalendar,
  listExternalCalendars,
  updateExternalCalendar,
  type DbExternalCalendar,
  type ExternalCalendarPatch,
} from "@/lib/db";
import { CALENDAR_UPDATED_EVENT } from "@/lib/planning/calendar";
import { AddCalendarMenu } from "./AddCalendarMenu";
import { CalendarGroup } from "./CalendarGroup";
import { CALENDAR_COLUMNS } from "./CalendarRow";
import { ADD_CALENDAR_ITEMS, CALENDAR_SOURCES, SOURCE_ORDER } from "./sources";

/** Tell every calendar view (and this page) to read again. */
const changed = () => window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT));

/**
 * Settings → Calendars: the student's other calendars, grouped by source, each
 * with its direction, whether the agent sees it and when it last synced. The
 * Add calendar button appears once a source offers an item (`ADD_CALENDAR_ITEMS`).
 * Failed writes are said in a line under the list, never in a toast.
 */
export function CalendarsSection() {
  const [calendars, setCalendars] = useState<DbExternalCalendar[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    listExternalCalendars()
      .then(setCalendars)
      .catch((e) => {
        console.error(e);
        setCalendars((c) => c ?? []);
      });
  }, []);
  useEffect(reload, [reload]);
  useWindowEvent(CALENDAR_UPDATED_EVENT, reload);

  const write = (job: Promise<unknown>) => {
    setError(null);
    job.then(changed).catch((e) => setError(String(e)));
  };
  const change = (c: DbExternalCalendar, patch: ExternalCalendarPatch) => {
    // Shown at once; the reload after the write confirms it.
    setCalendars((list) => list?.map((x) => (x.id === c.id ? { ...x, ...rowPatch(patch) } : x)) ?? list);
    write(updateExternalCalendar(c.id, patch));
  };
  const remove = (c: DbExternalCalendar) => {
    setCalendars((list) => list?.filter((x) => x.id !== c.id) ?? list);
    const before = CALENDAR_SOURCES[c.source].onRemove;
    write((before ? before(c) : Promise.resolve()).then(() => deleteExternalCalendar(c.id)));
  };

  const offered = ADD_CALENDAR_ITEMS.filter((item) => !item.offered || item.offered(calendars ?? []));
  const groups = SOURCE_ORDER.map((source) => ({
    source,
    rows: (calendars ?? []).filter((c) => c.source === source),
  })).filter((g) => g.rows.length > 0);

  return (
    <section id={settingsSectionId("Calendars")}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-foreground">Calendars</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Your other calendars in Oculus, and Oculus in them.</p>
        </div>
        {offered.length > 0 && <AddCalendarMenu items={offered} onError={setError} />}
      </div>

      {calendars != null && groups.length === 0 && (
        <p className="mt-4 text-xs text-muted-foreground">
          Nothing connected yet. A calendar added here shows beside your classes, so you can plan around shifts and other commitments.
        </p>
      )}

      {groups.length > 0 && (
        <>
          <div className={`${CALENDAR_COLUMNS} mt-4 border-b border-border-subtle pb-1.5 text-[11px] text-muted-foreground`}>
            <span>Calendar</span>
            <span>Direction</span>
            <span>Agent sees it</span>
            <span className="text-right">Synced</span>
            <span />
          </div>
          {groups.map((g) => (
            <CalendarGroup
              key={g.source}
              spec={CALENDAR_SOURCES[g.source]}
              calendars={g.rows}
              onChange={change}
              onRemove={remove}
              onError={setError}
            />
          ))}
          <p className="mt-2.5 text-[11.5px] text-muted-foreground">
            Imports refresh with each sync and from the calendar page's Refresh. Oculus never changes an event in a calendar it did not create.
          </p>
        </>
      )}

      {error && <p className="mt-2 text-[11.5px] text-destructive">{error}</p>}
    </section>
  );
}

/** A patch as the row's columns hold it, for drawing it before the reload. */
function rowPatch(patch: ExternalCalendarPatch): Partial<DbExternalCalendar> {
  const out: Partial<DbExternalCalendar> = {};
  if (patch.name !== undefined) out.name = patch.name;
  if (patch.color !== undefined) out.color = patch.color;
  if (patch.role !== undefined) out.role = patch.role;
  if (patch.agentVisible !== undefined) out.agent_visible = patch.agentVisible ? 1 : 0;
  return out;
}
