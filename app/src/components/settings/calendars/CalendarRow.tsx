import { Switch } from "@/components/ui/switch";
import type { DbExternalCalendar, ExternalCalendarPatch } from "@/lib/db";
import { ROW_INDENT, SWITCH_COLUMNS } from "./columns";
import { CalendarRowMenu } from "./CalendarRowMenu";
import { RowLabel } from "./RowLabel";

/** The second line: the account a Mac calendar lives in, or how many events
 *  a link holds. */
function note(c: DbExternalCalendar): string {
  if (c.account) return c.account;
  return `${c.event_count} ${c.event_count === 1 ? "event" : "events"}`;
}

/**
 * One of the student's calendars: its colour and name over its account (or
 * an error), Show (`role` `import` or `off`), Agent sees it and a ⋯. The
 * agent switch is drawn off and disabled while Show is off, keeping its
 * stored value for when Show comes back.
 */
export function CalendarRow({ calendar: c, onChange, onRefresh, onRemove }: {
  calendar: DbExternalCalendar;
  onChange: (patch: ExternalCalendarPatch) => void;
  onRefresh?: () => void;
  onRemove?: () => void;
}) {
  const shown = c.role === "import";
  return (
    <div data-calendar-row={c.id} className={`${SWITCH_COLUMNS} ${ROW_INDENT} py-1`}>
      <RowLabel color={c.color} name={c.name} off={!shown} detail={note(c)} error={c.last_error} />
      <Switch
        aria-label={`Show ${c.name}`}
        checked={shown}
        onCheckedChange={(on) => onChange({ role: on ? "import" : "off" })}
      />
      <Switch
        aria-label={`The agent sees ${c.name}`}
        checked={shown && c.agent_visible === 1}
        disabled={!shown}
        onCheckedChange={(agentVisible) => onChange({ agentVisible })}
      />
      <CalendarRowMenu
        calendar={c}
        onRename={(name) => onChange({ name })}
        onRecolor={(color) => onChange({ color })}
        onRefresh={shown ? onRefresh : undefined}
        onRemove={onRemove}
      />
    </div>
  );
}
