import type { DbExternalCalendar, ExternalCalendarPatch } from "@/lib/db";
import { CalendarGroupMenu } from "./CalendarGroupMenu";
import { CalendarRow } from "./CalendarRow";
import { SWITCH_COLUMNS } from "./columns";
import type { CalendarSourceSpec } from "./sources";

/** One source's calendars under its mark and name, with a ⋯ when the source
 *  can disconnect. Oculus's own calendars are listed apart (`OculusCalendars`). */
export function CalendarGroup({ spec, calendars, onChange, onRemove, onError }: {
  spec: CalendarSourceSpec;
  calendars: DbExternalCalendar[];
  onChange: (calendar: DbExternalCalendar, patch: ExternalCalendarPatch) => void;
  onRemove: (calendar: DbExternalCalendar) => void;
  onError: (message: string) => void;
}) {
  const { refresh, onDisconnect } = spec;
  return (
    <div className="border-b border-border-subtle py-1.5">
      <div className={`${SWITCH_COLUMNS} py-1.5`}>
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-surface text-foreground">
            <spec.icon size={15} weight={spec.iconWeight} />
          </span>
          <span className="truncate text-[13px] font-medium text-foreground">{spec.label}</span>
        </span>
        <span />
        <span />
        {onDisconnect ? (
          <CalendarGroupMenu
            label={spec.label}
            disconnectNote={spec.disconnectNote}
            onDisconnect={() => {
              onDisconnect(calendars).catch((e) => onError(String(e)));
            }}
          />
        ) : (
          <span />
        )}
      </div>
      {calendars.map((c) => (
        <CalendarRow
          key={c.id}
          calendar={c}
          onChange={(patch) => onChange(c, patch)}
          onRefresh={
            refresh ? () => void refresh([c]).catch((e) => onError(String(e))) : undefined
          }
          onRemove={spec.removableRows === false ? undefined : () => onRemove(c)}
        />
      ))}
    </div>
  );
}
