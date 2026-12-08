import type { DbExternalCalendar, ExternalCalendarPatch, ExternalSource } from "@/lib/db";
import { CalendarGroup } from "./CalendarGroup";
import { SWITCH_COLUMNS } from "./columns";
import { CALENDAR_SOURCES } from "./sources";

/** "Your calendars in Oculus": the Show and Agent sees it column labels on the
 *  title's line, then a group per source that has a calendar. */
export function ImportedCalendars({ groups, onChange, onRemove, onError }: {
  groups: { source: ExternalSource; rows: DbExternalCalendar[] }[];
  onChange: (calendar: DbExternalCalendar, patch: ExternalCalendarPatch) => void;
  onRemove: (calendar: DbExternalCalendar) => void;
  onError: (message: string) => void;
}) {
  return (
    <>
      <div className={`${SWITCH_COLUMNS} mt-6 pb-1.5`}>
        <h3 className="truncate text-[13px] font-semibold text-foreground">Your calendars in Oculus</h3>
        <span className="truncate text-[11px] text-muted-foreground">Show</span>
        <span className="truncate text-[11px] text-muted-foreground">
          <span className="@max-[26rem]:hidden">Agent sees it</span>
          <span className="hidden @max-[26rem]:inline">Agent</span>
        </span>
        <span />
      </div>
      <div className="border-t border-border-subtle">
        {groups.map((g) => (
          <CalendarGroup
            key={g.source}
            spec={CALENDAR_SOURCES[g.source]}
            calendars={g.rows}
            onChange={onChange}
            onRemove={onRemove}
            onError={onError}
          />
        ))}
      </div>
    </>
  );
}
