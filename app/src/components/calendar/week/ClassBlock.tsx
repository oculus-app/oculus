import { User } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  NO_SUBJECT,
  calTone,
  fmtEventTime,
  isPast,
  shortLocation,
  type PlacedBlock,
} from "@/lib/planning/calendar";
import { EventPopover } from "@/components/calendar/EventPopover";
import { RAIL_RESERVE } from "@/components/calendar/week/constants";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";

/** A timed class or recording drawn at the rectangle `layoutDay` computed. */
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
  const color = colors.get(event.subjectId);
  // A finished class loses its subject colour.
  const gone = isPast(event, today);
  const t = calTone(color, gone);
  const oneLine = height < 30;
  const tiny = height < 16;
  const icon = showIcon && !tiny;

  return (
    <EventPopover event={event}>
      <button
        type="button"
        data-block={event.id}
        data-gone={t["data-gone"]}
        className={cn(
          t.className,
          "absolute overflow-hidden rounded-[4px] border-l-2 text-left transition-colors hover:brightness-95 dark:hover:brightness-125",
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
          borderLeftColor: "var(--tone-bar)",
          backgroundColor: "var(--tone-fill)",
        }}
      >
        <span
          className={cn(
            "flex min-w-0 items-center gap-1 font-medium",
            tiny ? "text-[9.5px] leading-[10px]" : "text-[10.5px] leading-4",
            gone ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {icon &&
            (event.subjectId === NO_SUBJECT ? (
              <User size={11} className={cn("shrink-0 text-muted-foreground", gone && "opacity-50")} />
            ) : (
              <SubjectIcon code={event.subjectCode} size={11} className={cn("shrink-0", gone && "opacity-50")} />
            ))}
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
            {event.location ? ` · ${shortLocation(event.location)}` : ""}
          </span>
        )}
      </button>
    </EventPopover>
  );
}
