import { startOfDay } from "@/lib/format/format";
import { addDays, addMonths, monthGrid, startOfWeek } from "./dates";
import { fmtFullDate, fmtMonth, fmtWeekRange } from "./query";

/**
 * The calendar's views, in the order the toolbar and Display list them. A
 * new view is one entry here and one in {@link VIEW_NAV}, which the type
 * makes required, plus its branch in `CalendarPage`.
 */
export const CAL_VIEWS = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "day", label: "Day" },
  { value: "agenda", label: "Upcoming" },
] as const;

export type CalView = (typeof CAL_VIEWS)[number]["value"];

export function isCalView(value: unknown): value is CalView {
  return CAL_VIEWS.some((v) => v.value === value);
}

interface ViewNav {
  /** The anchor one period on; absent for a view with no periods. */
  step?: (anchor: Date, dir: 1 | -1) => Date;
  /** The toolbar's name for what is on screen. */
  period: (anchor: Date) => string;
  /** The days on screen, `[from, to)` in ms; `to` is null for no end. */
  range: (anchor: Date, today: Date) => [number, number | null];
}

export const VIEW_NAV: Record<CalView, ViewNav> = {
  month: {
    step: (a, dir) => addMonths(a, dir),
    period: fmtMonth,
    range: (a) => {
      const grid = monthGrid(a);
      return [grid[0][0].getTime(), addDays(grid[5][6], 1).getTime()];
    },
  },
  week: {
    step: (a, dir) => addDays(startOfWeek(a), dir * 7),
    period: fmtWeekRange,
    range: (a) => {
      const from = startOfWeek(a);
      return [from.getTime(), addDays(from, 7).getTime()];
    },
  },
  day: {
    step: (a, dir) => addDays(startOfDay(a), dir),
    period: fmtFullDate,
    range: (a) => {
      const from = startOfDay(a);
      return [from.getTime(), addDays(from, 1).getTime()];
    },
  },
  agenda: {
    period: () => "From today",
    range: (_a, today) => [startOfDay(today).getTime(), null],
  },
};
