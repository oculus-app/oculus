import { useState } from "react";
import { cn } from "@/lib/utils";
import {
  CHIP_PX,
  calTone,
  eventColor,
  fmtEventTime,
  instantFill,
  isPast,
  type CalEvent,
} from "@/lib/planning/calendar";
import { EventMark } from "@/components/calendar/EventMark";
import { EventPopover } from "@/components/calendar/EventPopover";
import { FoldedList } from "@/components/calendar/FoldedList";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/**
 * One marker for every instant folded into a minute (or one day's strip cell).
 * Free on the grid it spans the column with the loudest item's title and "+N";
 * on a block's rail it draws the mark (and "+N") in Week, or mark, time and
 * title in Day (`wide`). A single item opens `EventPopover`; a fold opens
 * `FoldedList`.
 */
export function InstantChip({
  events,
  top,
  rail,
  wide = false,
  railWidth,
  today,
  colors,
  strip = false,
}: {
  events: CalEvent[];
  top?: number;
  rail: boolean;
  /** Wide column (Day view): room for time and title on the rail too. */
  wide?: boolean;
  railWidth?: string;
  today: Date;
  colors: Map<number, string>;
  /** In the strip above the grid: in flow, showing the item's time. */
  strip?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (events.length === 0) return null;
  const lead = events[0];
  const more = events.length - 1;
  const gone = events.every((e) => isPast(e, today));
  const t = calTone(eventColor(lead, colors), gone);
  const fill = instantFill(lead);
  const compact = !strip && rail && !wide;
  // An all-day imported event in the strip keeps the grid's dashed outline.
  const external = lead.kind === "external" && !compact;
  const showTime = strip || wide;
  const timeSuffix = lead.allDay ? "" : ` · ${fmtEventTime(lead)}`;
  const label =
    more > 0 ? `${lead.title} +${more}${timeSuffix}` : `${lead.title}${timeSuffix}`;

  const chip = (
    <button
      type="button"
      data-instant={lead.id}
      data-rail={rail ? "1" : undefined}
      data-gone={t["data-gone"]}
      aria-label={label}
      className={cn(
        t.className,
        "flex min-w-0 items-center gap-1 overflow-hidden text-left transition-colors hover:brightness-95 dark:hover:brightness-125",
        strip
          ? "w-full rounded-[4px] border-l-2 px-1.5 py-0.5"
          : "absolute z-20 rounded-[3px] shadow-xs",
        !strip && (compact ? "justify-center px-1" : "border-l-2 px-1"),
      )}
      style={{
        ...t.style,
        ...(strip
          ? {}
          : {
              top,
              height: CHIP_PX,
              right: 2,
              ...(rail
                ? {
                    width: compact ? undefined : railWidth,
                    minWidth: compact ? CHIP_PX + 2 : undefined,
                  }
                : { left: 2 }),
            }),
        ...(external
          ? { border: "1px dashed color-mix(in srgb, var(--tone-bar) 60%, transparent)" }
          : { borderLeftColor: compact ? undefined : "var(--tone-bar)" }),
        boxShadow: compact
          ? "inset 0 0 0 1px color-mix(in srgb, var(--tone-bar) 55%, transparent)"
          : undefined,
        backgroundColor: fill,
      }}
    >
      <EventMark kind={lead.kind} color="var(--tone-bar)" size={9} />
      {!compact && showTime && !lead.allDay && (
        <span className="shrink-0 text-[9.5px] tabular-nums leading-4 text-muted-foreground">
          {fmtEventTime(lead)}
        </span>
      )}
      {!compact && (
        <span
          className={cn(
            "min-w-0 truncate leading-4",
            strip ? "text-[10.5px]" : "text-[10px]",
            external ? "font-normal" : "font-medium",
            gone || external ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {lead.title}
        </span>
      )}
      {more > 0 && (
        <span
          className={cn(
            "shrink-0 rounded-full px-1 text-[9.5px] font-semibold tabular-nums leading-[14px]",
            compact ? "text-foreground" : "ml-auto bg-foreground/10 text-foreground",
          )}
        >
          +{more}
        </span>
      )}
    </button>
  );

  if (more === 0) {
    return (
      <EventPopover event={lead} tooltip={compact ? label : undefined}>
        {chip}
      </EventPopover>
    );
  }

  const trigger = <PopoverTrigger asChild>{chip}</PopoverTrigger>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {compact ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <PopoverContent side="left" align="start" className="w-auto overflow-hidden p-0">
        <FoldedList events={events} today={today} colors={colors} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
