import { useMemo } from "react";
import { startOfDay } from "@/lib/format/format";
import { useNow } from "@/hooks/ui/useNow";
import type { CalEvent } from "@/lib/planning/calendar";
import { TimeGrid } from "@/components/calendar/week/TimeGrid";
import { DaySide } from "@/components/calendar/day/DaySide";

/**
 * One day: the week's hour grid as a single column, capped so a block stays a
 * readable width, and beside it the side column that says the day in words.
 * Under 760px of pane the column moves under the grid, folded
 * (`.cal-day` in `styles/calendar.css`).
 */
export function DayView({
  day,
  events,
  colors,
  fullDay = false,
}: {
  day: Date;
  events: CalEvent[];
  colors: Map<number, string>;
  fullDay?: boolean;
}) {
  const days = useMemo(() => [startOfDay(day)], [day]);
  const now = useNow();
  return (
    <div className="cal-day-pane h-full">
      <div className="cal-day h-full">
        <div className="cal-day-grid">
          <TimeGrid days={days} events={events} colors={colors} fullDay={fullDay} />
        </div>
        <DaySide day={days[0]} events={events} colors={colors} now={now} />
      </div>
    </div>
  );
}
