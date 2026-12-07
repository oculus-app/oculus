import { useMemo } from "react";
import { weekDays, type CalEvent } from "@/lib/planning/calendar";
import { TimeGrid } from "@/components/calendar/week/TimeGrid";

/** The timetable: a week's hour grid of classes, from Monday (`WEEK_START`). */
export function WeekView({
  anchor,
  events,
  colors,
  fullDay = false,
  onOpenDay,
}: {
  anchor: Date;
  events: CalEvent[];
  colors: Map<number, string>;
  fullDay?: boolean;
  /** Opens a day in the Day view from its number in the header. */
  onOpenDay?: (day: Date) => void;
}) {
  const days = useMemo(() => weekDays(anchor), [anchor]);
  return <TimeGrid days={days} events={events} colors={colors} fullDay={fullDay} onOpenDay={onOpenDay} />;
}
