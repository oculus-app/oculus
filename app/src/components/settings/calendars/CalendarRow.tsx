import { Warning } from "@phosphor-icons/react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TagDot } from "@/components/projects/tags/TagDot";
import {
  calendarTagColor,
  NOTES_PAUSED_MESSAGE,
  type ExportLayer,
} from "@/lib/planning/calendar";
import { fmtClock, fmtFullStamp, sqliteUtcToMs } from "@/lib/format/format";
import type { DbExternalCalendar, ExternalCalendarPatch, ExternalRole } from "@/lib/db";
import { CalendarRowMenu } from "./CalendarRowMenu";
import { ExportRowMenu } from "./ExportRowMenu";

/** Calendar, Direction, Agent sees it, Synced, then the row's ⋯; the header
 *  row uses the same template so the columns line up. */
export const CALENDAR_COLUMNS = "grid grid-cols-[minmax(0,1fr)_9.5rem_5.5rem_4.5rem_1.5rem] items-center gap-x-4";

const ROLE_LABEL: Record<ExternalRole, string> = { import: "Import", off: "Off", export: "Export" };

/** What the second line says: export provenance, the account a Mac calendar
 *  lives in, or how many events a link holds. */
function note(c: DbExternalCalendar): string {
  if (c.role === "export") {
    return c.account ? `${c.account} · Created by Oculus` : "Created by Oculus";
  }
  if (c.account) return c.account;
  return `${c.event_count} ${c.event_count === 1 ? "event" : "events"}`;
}

/**
 * One connected calendar: its colour and name, which way it goes (a link is
 * only ever read; a Mac calendar is Import or Off; Oculus's calendars write
 * out, and Oculus pulls notes back both ways), whether the agent sees its
 * events, and when it last synced. A paused sync or failed refresh says why
 * under the name.
 */
export function CalendarRow({
  calendar: c,
  onChange,
  onRefresh,
  onRemove,
  onChangeLayers,
  onTurnOffExport,
}: {
  calendar: DbExternalCalendar;
  onChange: (patch: ExternalCalendarPatch) => void;
  onRefresh?: () => void;
  onRemove?: () => void;
  onChangeLayers?: (layers: ExportLayer[]) => void;
  onTurnOffExport?: () => void;
}) {
  const synced = sqliteUtcToMs(c.synced_at);
  const paused = c.role === "export" && c.last_error === NOTES_PAUSED_MESSAGE;
  return (
    <div data-calendar-row={c.id} className={`${CALENDAR_COLUMNS} py-1.5 pl-[34px]`}>
      <span className="flex min-w-0 items-center gap-2">
        <TagDot color={calendarTagColor(c.color)} className="size-2.5" />
        <span className="min-w-0">
          <span className="block truncate text-[12.5px] text-foreground">{c.name}</span>
          {paused ? (
            <span className="flex items-start gap-1 text-[11px] leading-snug text-warning">
              <Warning size={11} weight="fill" className="mt-[2px] shrink-0" />
              <span>{c.last_error}</span>
            </span>
          ) : c.last_error ? (
            <span className="block text-[11px] leading-snug text-destructive" title={c.last_error}>
              {c.last_error}
            </span>
          ) : (
            <span className="block truncate text-[11px] text-muted-foreground">{note(c)}</span>
          )}
        </span>
      </span>
      {c.source === "mac" && c.role !== "export" ? (
        <Select value={c.role} onValueChange={(role) => onChange({ role: role as ExternalRole })}>
          <SelectTrigger aria-label={`${c.name} direction`} size="sm" className="h-7 w-32 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["import", "off"] as const).map((role) => (
              <SelectItem key={role} value={role} className="text-xs">
                {ROLE_LABEL[role]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : c.role === "export" ? (
        <span className="pl-2.5 text-xs whitespace-nowrap text-muted-foreground">
          {c.export_slot === "own" ? "Export · notes both ways" : "Export"}
        </span>
      ) : (
        <span className="pl-2.5 text-xs text-muted-foreground">{ROLE_LABEL[c.role]} only</span>
      )}
      <span>
        {c.role === "export" ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <Switch
            aria-label={`The agent sees ${c.name}`}
            checked={c.agent_visible === 1}
            onCheckedChange={(agentVisible) => onChange({ agentVisible })}
          />
        )}
      </span>
      <span
        className="truncate text-right text-[11.5px] tabular-nums text-muted-foreground"
        title={synced ? fmtFullStamp(synced) : undefined}
      >
        {synced ? fmtClock(synced) : "Not yet"}
      </span>
      {c.role === "export" && onChangeLayers && onTurnOffExport ? (
        <ExportRowMenu
          calendar={c}
          onChangeLayers={onChangeLayers}
          onRefresh={onRefresh}
          onTurnOff={onTurnOffExport}
        />
      ) : (
        <CalendarRowMenu
          calendar={c}
          onRename={(name) => onChange({ name })}
          onRecolor={(color) => onChange({ color })}
          onRefresh={onRefresh}
          onRemove={onRemove}
        />
      )}
    </div>
  );
}
