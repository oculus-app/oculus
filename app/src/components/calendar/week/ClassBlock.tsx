import { cn } from "@/lib/utils";
import {
  calTone,
  eventColor,
  fmtEventTime,
  isPast,
  shortLocation,
  type PlacedBlock,
} from "@/lib/planning/calendar";
import { EventPopover } from "@/components/calendar/EventPopover";
import { EventSubjectIcon } from "@/components/calendar/EventSubjectIcon";
import { RAIL_RESERVE } from "@/components/calendar/week/constants";

/**
 * A timed class, recording or imported event drawn at the rectangle
 * `layoutDay` computed. An imported one is quieter: a dashed outline in its
 * calendar's colour over a near-card fill, its title regular and muted.
 */
export function ClassBlock({
  placed,
  today,
  colors,
  reserve = RAIL_RESERVE,
  showIcon = false,
}: {
  placed: PlacedBlock;
  today: Date;
  colors: Map<number, string>;
  /** Right padding when a rail chip sits over this block's text. */
  reserve?: string;
  /** Show the subject icon before the title (Day view; Week stays text-only). */
  showIcon?: boolean;
}) {
  const { event, top, height, lane, span, of, railOverText } = placed;
  // A finished class loses its subject colour.
  const gone = isPast(event, today);
  const t = calTone(eventColor(event, colors), gone);
  const external = event.kind === "external";
  const oneLine = height < 30;
  const tiny = height < 16;
  const icon = showIcon && !tiny && !external;

  return (
    <EventPopover event={event}>
      <button
        type="button"
        data-block={event.id}
        data-gone={t["data-gone"]}
        className={cn(
          t.className,
          "absolute overflow-hidden text-left transition-colors hover:brightness-95 dark:hover:brightness-125",
          external ? "rounded-[5px] border border-dashed" : "rounded-[4px] border-l-2",
          oneLine
            ? "flex items-center gap-1.5 px-1.5"
            : "flex flex-col justify-start px-1.5 py-0.5",
        )}
        style={{
          ...t.style,
          top,
          height,
          left: `calc(${(lane / of) * 100}% + 2px)`,
          width: `calc(${(span / of) * 100}% - 4px)`,
          paddingRight: railOverText ? reserve : undefined,
          ...(external
            ? { borderColor: "color-mix(in srgb, var(--tone-bar) 60%, transparent)", backgroundColor: "var(--tone-fill-ext)" }
            : { borderLeftColor: "var(--tone-bar)", backgroundColor: "var(--tone-fill)" }),
        }}
      >
        <span
          className={cn(
            "flex min-w-0 items-center gap-1",
            tiny ? "text-[9.5px] leading-[10px]" : "text-[10.5px] leading-4",
            external ? "font-normal" : "font-medium",
            gone || external ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {icon && (
            <EventSubjectIcon
              event={event}
              size={11}
              className={cn(gone && "opacity-50")}
              personalClassName="text-muted-foreground"
            />
          )}
          <span className="min-w-0 truncate">{event.title}</span>
        </span>
        {oneLine ? (
          <span
            className={cn(
              "shrink-0 tabular-nums text-muted-foreground",
              tiny ? "text-[9px] leading-[10px]" : "text-[9.5px] leading-4",
            )}
          >
            {fmtEventTime(event).split("–")[0]}
          </span>
        ) : (
          <span className="block truncate text-[10px] leading-3.5 text-muted-foreground">
            {fmtEventTime(event)}
            {external
              ? ` · ${event.calendarName}`
              : event.location
                ? ` · ${shortLocation(event.location)}`
                : ""}
          </span>
        )}
      </button>
    </EventPopover>
  );
}
