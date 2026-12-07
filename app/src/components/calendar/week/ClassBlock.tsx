import { cn } from "@/lib/utils";
import {
  fmtEventTime,
  isPast,
  shortLocation,
  type PlacedBlock,
} from "@/lib/planning/calendar";
import { EventPopover } from "@/components/calendar/EventPopover";
import { RAIL_RESERVE } from "@/components/calendar/week/constants";

/** A timed class or recording drawn at the rectangle `layoutDay` computed. */
export function ClassBlock({
  placed,
  today,
  colors,
  reserve = RAIL_RESERVE,
}: {
  placed: PlacedBlock;
  today: Date;
  colors: Map<number, string>;
  /** Right padding when a rail chip sits over this block's text. */
  reserve?: string;
}) {
  const { event, top, height, lane, span, of, railOverText } = placed;
  const color = colors.get(event.subjectId) ?? "";
  // A finished class loses its subject colour.
  const gone = isPast(event, today);
  const tone = gone ? "var(--color-chart-other)" : color;
  const oneLine = height < 30;
  const tiny = height < 16;

  return (
    <EventPopover event={event} color={color}>
      <button
        type="button"
        data-block={event.id}
        className={cn(
          "absolute overflow-hidden rounded-[4px] border-l-2 text-left transition-colors hover:brightness-95 dark:hover:brightness-125",
          oneLine
            ? "flex items-center gap-1.5 px-1.5"
            : "flex flex-col justify-start px-1.5 py-0.5",
        )}
        style={{
          top,
          height,
          left: `calc(${(lane / of) * 100}% + 2px)`,
          width: `calc(${(span / of) * 100}% - 4px)`,
          paddingRight: railOverText ? reserve : undefined,
          borderLeftColor: tone,
          backgroundColor: `color-mix(in srgb, ${tone} ${gone ? 12 : 18}%, var(--color-card))`,
        }}
      >
        <span
          className={cn(
            "min-w-0 truncate font-medium",
            tiny ? "text-[9.5px] leading-[10px]" : "text-[10.5px] leading-4",
            gone ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {event.title}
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
            {event.location ? ` · ${shortLocation(event.location)}` : ""}
          </span>
        )}
      </button>
    </EventPopover>
  );
}
