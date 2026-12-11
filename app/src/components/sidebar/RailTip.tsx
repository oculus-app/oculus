import { RAIL_NEW_TAB_HINT } from "@/lib/shell/railClicks";

/** A rail button's tooltip: its name, its shortcut if it has one, and the
 *  right-click hint, the last two in the muted small line. */
export function RailTip({ label, shortcut }: { label: string; shortcut?: string }) {
  return (
    <>
      {label}
      {shortcut && <span className="text-[11px] text-background/60">{shortcut}</span>}
      <span className="text-[11px] text-background/60">{RAIL_NEW_TAB_HINT}</span>
    </>
  );
}
