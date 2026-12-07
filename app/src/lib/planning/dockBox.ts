/**
 * Where the Tasks section's chat dock draws its open panel. Pure, in the
 * pane's layout pixels. docs/projects.md, "The chat dock".
 */
import { clampBox, type Bounds, type Box } from "@/lib/ui/floatingBox";

/** The dock's least size: the compact composer's controls and a card's rows
 *  need more than a side window's. */
export const DOCK_MIN = { w: 320, h: 260 };
/** The panel's width when it first opens. */
const DOCK_WIDTH = 380;
/** Below this pane width (46rem) the panel sits 12px in, not 16. */
const NARROW_DOCK_PANE = 736;
/** What the panel keeps clear of the pane's foot. */
const FOOT = 16;

/** The pane the dock floats in: its size, and where the page's toolbar ends,
 *  which no panel rises above. */
export interface DockPane {
  width: number;
  height: number;
  top: number;
}

export const dockBounds = ({ width, height, top }: DockPane): Bounds => ({ width, height, top, bottom: height - FOOT });

/** The box the panel opens at: the pane's bottom right, `DOCK_WIDTH` wide,
 *  from just under the toolbar to 16px above the foot. */
export function defaultDockBox(pane: DockPane): Box {
  const inset = pane.width < NARROW_DOCK_PANE ? 12 : 16;
  const w = Math.min(DOCK_WIDTH, pane.width - inset * 2);
  return { x: pane.width - inset - w, y: pane.top, w, h: pane.height - FOOT - pane.top };
}

/** The box drawn in `pane`: the saved one, or the default, held inside the
 *  pane. A pane smaller than the saved box squeezes what is drawn, never what
 *  is saved, so the panel returns to its place when the pane grows. */
export const drawnDockBox = (saved: Box | null, pane: DockPane): Box =>
  clampBox(saved ?? defaultDockBox(pane), dockBounds(pane), DOCK_MIN);
