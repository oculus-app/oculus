/** Name, Show, Agent sees it, ⋯. Both lists and their header use it, so the
 *  switches line up down the page; only the name column gives way, and in a
 *  section under 26rem (a split pane, page zoom) the switch columns close in
 *  to the switch's own width. */
export const SWITCH_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_4.5rem_5.5rem_1.5rem] items-center gap-x-3 @max-[26rem]:grid-cols-[minmax(0,1fr)_2rem_2rem_1.5rem] @max-[26rem]:gap-x-2";

/** The imported rows' indent under their group's mark, less in a narrow section. */
export const ROW_INDENT = "pl-[34px] @max-[26rem]:pl-3";
