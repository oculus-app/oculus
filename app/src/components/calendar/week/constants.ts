import type { CalKind } from "@/lib/planning/calendar";

/** `Extract`, so a renamed {@link CalKind} breaks here too. */
export type StripKind = Extract<CalKind, "due" | "note" | "task">;

export const STRIP_LABEL: Record<StripKind, string> = {
  due: "Due",
  note: "Notes",
  task: "Tasks",
};

/** Minimum hour height (px); fitted hours stretch above this to fill the card. */
export const HOUR_PX = 46;
export const GUTTER = "3.25rem";
/** Narrowest the week draws (gutter + 7×96px); below it the view scrolls
 *  sideways, since a narrower column cannot hold even a truncated title. */
export const MIN_GRID_PX = 724;
/** Right padding reserved on a block's text when a week rail chip sits over it. */
export const RAIL_RESERVE = "28px";
/** Day's rail lane: chips there show time and title, so the classes give it room. */
export const DAY_RAIL = "min(34%, 240px)";
/** A block's own right padding when the rail has a lane and never covers it. */
export const LANE_RESERVE = "6px";
