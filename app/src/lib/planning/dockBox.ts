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
/** Below this pane width (46rem) the closed dock turns round and the panel sits
 *  12px in, not 16. */
export const NARROW_DOCK_PANE = 736;
/** Below this pane width (64rem) a selection turns the closed dock round and
 *  shifts `SelectionBar` left so the two never meet. */
export const SELECTION_DOCK_PANE = 1024;
/** Right padding `SelectionBar` reserves under `SELECTION_DOCK_PANE` (12px
 *  edge + 44px round button + 12px air). */
export const BAR_CLEAR_RIGHT = 68;
/** What the panel keeps clear of the pane's foot. */
export const DOCK_FOOT = 16;
/** Foot clearance while `SelectionBar` shows (20px offset + 44px bar + 8px air). */
export const DOCK_FOOT_WITH_BAR = 72;

/** The pane the dock floats in: its size, where the page's toolbar ends (which
 *  no panel rises above), and whether `SelectionBar` is shown at its foot. */
export interface DockPane {
  width: number;
  height: number;
  top: number;
  hasBar?: boolean;
}

const footOf = (pane: DockPane) => (pane.hasBar ? DOCK_FOOT_WITH_BAR : DOCK_FOOT);

export const dockBounds = (pane: DockPane): Bounds => ({
  width: pane.width,
  height: pane.height,
  top: pane.top,
  bottom: pane.height - footOf(pane),
});

/** The box the panel opens at: the pane's bottom right, `DOCK_WIDTH` wide,
 *  from just under the toolbar to `footOf(pane)` above the foot. */
export function defaultDockBox(pane: DockPane): Box {
  const inset = pane.width < NARROW_DOCK_PANE ? 12 : 16;
  const w = Math.min(DOCK_WIDTH, pane.width - inset * 2);
  return { x: pane.width - inset - w, y: pane.top, w, h: pane.height - footOf(pane) - pane.top };
}

/** The closed dock's shape and `SelectionBar`'s right padding at `paneWidth`,
 *  mirroring the `@max-[46rem]/dockpane` and `@max-[64rem]/dockpane` CSS rules. */
export function dockClosedLayout(paneWidth: number, hasSelection: boolean): {
  round: boolean;
  inset: number;
  barPaddingRight: number;
} {
  const round = hasSelection ? paneWidth < SELECTION_DOCK_PANE : paneWidth < NARROW_DOCK_PANE;
  const inset = paneWidth < NARROW_DOCK_PANE ? 12 : 16;
  const barPaddingRight = hasSelection && paneWidth < SELECTION_DOCK_PANE ? BAR_CLEAR_RIGHT : 16;
  return { round, inset, barPaddingRight };
}

/** The box drawn in `pane`: the saved one, or the default, held inside the
 *  pane. A pane smaller than the saved box squeezes what is drawn, never what
 *  is saved, so the panel returns to its place when the pane grows. */
export const drawnDockBox = (saved: Box | null, pane: DockPane): Box =>
  clampBox(saved ?? defaultDockBox(pane), dockBounds(pane), DOCK_MIN);
