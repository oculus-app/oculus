import { useState } from "react";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { DbExternalCalendar, ExternalCalendarPatch } from "@/lib/db";
import { CalendarRow } from "./CalendarRow";
import type { CalendarSourceSpec } from "./sources";

/** One source's calendars under its name and what it reads, with a Refresh
 *  for the whole group once the source can refresh. */
export function CalendarGroup({ spec, calendars, onChange, onRemove, onError }: {
  spec: CalendarSourceSpec;
  calendars: DbExternalCalendar[];
  onChange: (calendar: DbExternalCalendar, patch: ExternalCalendarPatch) => void;
  onRemove: (calendar: DbExternalCalendar) => void;
  onError: (message: string) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const { refresh } = spec;
  const run = (list: DbExternalCalendar[]) => {
    if (!refresh) return;
    setRefreshing(true);
    refresh(list)
      .catch((e) => onError(String(e)))
      .finally(() => setRefreshing(false));
  };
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
        {refresh && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Refresh ${spec.label}`}
                disabled={refreshing}
                onClick={() => run(calendars)}
                className="text-muted-foreground"
              >
                <ArrowsClockwise size={13} className={cn(refreshing && "animate-spin")} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Refresh now</TooltipContent>
          </Tooltip>
        )}
      </div>
      {calendars.map((c) => (
        <CalendarRow
          key={c.id}
          calendar={c}
          onChange={(patch) => onChange(c, patch)}
          onRefresh={refresh && (() => run([c]))}
          onRemove={() => onRemove(c)}
        />
      ))}
    </div>
  );
}
