import { useState, type ReactNode } from "react";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { DbExternalCalendar, ExternalCalendarPatch } from "@/lib/db";
import { EXPORT_SLOTS, slotRow, type ExportLayer } from "@/lib/planning/calendar";
import { CalendarGroupMenu } from "./CalendarGroupMenu";
import { CalendarRow } from "./CalendarRow";
import type { CalendarSourceSpec } from "./sources";

/** One source's calendars under its name and what it reads, with a Refresh
 *  for the whole group once the source can refresh and a ⋯ menu when it can
 *  disconnect. Oculus's calendars render last inside their group, Oculus first. */
export function CalendarGroup({
  spec,
  calendars,
  banner,
  footer,
  onChange,
  onRemove,
  onChangeLayers,
  onTurnOffExport,
  onError,
}: {
  spec: CalendarSourceSpec;
  calendars: DbExternalCalendar[];
  banner?: ReactNode;
  footer?: ReactNode;
  onChange: (calendar: DbExternalCalendar, patch: ExternalCalendarPatch) => void;
  onRemove: (calendar: DbExternalCalendar) => void;
  onChangeLayers?: (calendar: DbExternalCalendar, layers: ExportLayer[]) => void;
  onTurnOffExport?: (calendar: DbExternalCalendar) => void;
  onError: (message: string) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const { refresh, onDisconnect } = spec;
  const run = (list: DbExternalCalendar[], scope: "group" | "row") => {
    if (!refresh) return;
    setRefreshing(true);
    refresh(list, scope)
      .catch((e) => onError(String(e)))
      .finally(() => setRefreshing(false));
  };
  const disconnect = () => {
    if (!onDisconnect) return;
    onDisconnect(calendars).catch((e) => onError(String(e)));
  };
  const ordered = [
    ...calendars.filter((c) => c.role !== "export"),
    ...EXPORT_SLOTS.flatMap((slot) => slotRow(calendars, slot) ?? []),
  ];
  const hasDisconnectable = calendars.some((c) => c.role !== "export");
  return (
    <div className="border-b border-border-subtle py-2">
      <div className="flex items-center gap-2.5 py-1.5">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-surface text-foreground">
          <spec.icon size={16} weight={spec.iconWeight} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-foreground">{spec.label}</span>
          <span className="block truncate text-[11.5px] text-muted-foreground">{spec.detail}</span>
        </span>
        {refresh && calendars.length > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Refresh ${spec.label}`}
                disabled={refreshing}
                onClick={() => run(calendars, "group")}
                className="text-muted-foreground"
              >
                <ArrowsClockwise size={13} className={cn(refreshing && "animate-spin")} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Refresh now</TooltipContent>
          </Tooltip>
        )}
        {onDisconnect && hasDisconnectable && (
          <CalendarGroupMenu
            label={spec.label}
            disconnectNote={spec.disconnectNote}
            onDisconnect={disconnect}
          />
        )}
      </div>
      {banner}
      {ordered.map((c) => (
        <CalendarRow
          key={c.id}
          calendar={c}
          onChange={(patch) => onChange(c, patch)}
          onRefresh={
            refresh && (c.role === "import" || c.role === "export")
              ? () => run([c], "row")
              : undefined
          }
          onRemove={
            c.role === "export" || spec.removableRows === false ? undefined : () => onRemove(c)
          }
          onChangeLayers={
            c.role === "export" && onChangeLayers
              ? (layers) => onChangeLayers(c, layers)
              : undefined
          }
          onTurnOffExport={
            c.role === "export" && onTurnOffExport ? () => onTurnOffExport(c) : undefined
          }
        />
      ))}
      {footer}
    </div>
  );
}
