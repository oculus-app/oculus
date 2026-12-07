import { describe, expect, test } from "bun:test";
import {
  BAR_CLEAR_RIGHT,
  DOCK_FOOT,
  DOCK_FOOT_WITH_BAR,
  DOCK_MIN,
  NARROW_DOCK_PANE,
  SELECTION_DOCK_PANE,
  defaultDockBox,
  dockBounds,
  dockClosedLayout,
  drawnDockBox,
} from "@/lib/planning/dockBox";
import { dragBox } from "@/lib/ui/floatingBox";

// A 1440 × 900 window with the nav open: the Tasks column, its toolbar ending at 104.
const wide = { width: 1080, height: 840, top: 104 };

describe("the Tasks dock's box", () => {
  test("opens at the bottom right, 380 wide, from under the toolbar to 16 above the foot", () => {
    expect(defaultDockBox(wide)).toEqual({ x: 1080 - 16 - 380, y: 104, w: 380, h: 840 - 16 - 104 });
    expect(drawnDockBox(null, wide)).toEqual(defaultDockBox(wide));
  });

  test("sits 12px in on a narrow pane, and never wider than it", () => {
    expect(defaultDockBox({ ...wide, width: 660 })).toMatchObject({ x: 660 - 12 - 380, w: 380 });
    expect(drawnDockBox(null, { ...wide, width: 360 })).toMatchObject({ x: 12, w: 360 - 24 });
  });

  test("a saved box is drawn where it was left, held inside the pane", () => {
    const saved = { x: 300, y: 200, w: 540, h: 500 };
    expect(drawnDockBox(saved, wide)).toEqual(saved);
    expect(drawnDockBox({ ...saved, x: 2000, y: -40 }, wide)).toEqual({ ...saved, x: 1080 - 8 - 540, y: 104 });
  });

  test("a smaller pane squeezes what is drawn, not what is saved", () => {
    const saved = { x: 600, y: 104, w: 460, h: 720 };
    const narrow = { width: 640, height: 600, top: 140 };
    const drawn = drawnDockBox(saved, narrow);
    expect(drawn).toEqual({ x: 640 - 8 - 460, y: 140, w: 460, h: 600 - 16 - 140 });
    // The saved box is untouched, so a pane growing back draws it where it was.
    expect(saved).toEqual({ x: 600, y: 104, w: 460, h: 720 });
    expect(drawnDockBox(saved, wide)).toEqual(saved);
    // Never below the dock's least size, however small the pane.
    expect(drawnDockBox(saved, { width: 300, height: 300, top: 104 })).toMatchObject(DOCK_MIN);
  });

  test("no drag takes it above the toolbar, and a resize keeps the dock's least size", () => {
    const box = defaultDockBox(wide);
    const bounds = dockBounds(wide);
    expect(dragBox(box, "move", 0, -900, bounds, DOCK_MIN).y).toBe(104);
    expect(dragBox(box, "n", 0, -900, bounds, DOCK_MIN)).toMatchObject({ y: 104, h: box.h });
    expect(dragBox(box, "n", 0, 900, bounds, DOCK_MIN)).toMatchObject({ h: DOCK_MIN.h, y: box.y + box.h - DOCK_MIN.h });
    expect(dragBox(box, "w", 900, 0, bounds, DOCK_MIN)).toMatchObject({ w: DOCK_MIN.w, x: box.x + box.w - DOCK_MIN.w });
  });

  test("rises above SelectionBar while rows are selected, and returns when the selection clears", () => {
    const withBar = { ...wide, hasBar: true };
    expect(dockBounds(wide).bottom).toBe(wide.height - DOCK_FOOT);
    expect(dockBounds(withBar).bottom).toBe(wide.height - DOCK_FOOT_WITH_BAR);
    expect(defaultDockBox(withBar)).toEqual({
      x: 1080 - 16 - 380,
      y: 104,
      w: 380,
      h: 840 - DOCK_FOOT_WITH_BAR - 104,
    });
    // A saved full-height box shrinks to clear the bar, then restores unchanged once cleared.
    const saved = { x: 684, y: 104, w: 380, h: 720 };
    const lifted = drawnDockBox(saved, withBar);
    expect(lifted.y + lifted.h).toBe(wide.height - DOCK_FOOT_WITH_BAR);
    expect(drawnDockBox(saved, wide)).toEqual(saved);
  });
});

describe("the closed dock and selection bar at the two breakpoints", () => {
  test("without a selection, the dock turns round below 46rem (736px)", () => {
    expect(dockClosedLayout(NARROW_DOCK_PANE, false)).toEqual({ round: false, inset: 16, barPaddingRight: 16 });
    expect(dockClosedLayout(NARROW_DOCK_PANE - 1, false)).toEqual({ round: true, inset: 12, barPaddingRight: 16 });
  });

  test("with a selection, the dock turns round and SelectionBar reserves 68px below 64rem (1024px)", () => {
    expect(dockClosedLayout(SELECTION_DOCK_PANE, true)).toEqual({ round: false, inset: 16, barPaddingRight: 16 });
    expect(dockClosedLayout(SELECTION_DOCK_PANE - 1, true)).toEqual({
      round: true,
      inset: 16,
      barPaddingRight: BAR_CLEAR_RIGHT,
    });
    expect(dockClosedLayout(NARROW_DOCK_PANE - 1, true)).toEqual({
      round: true,
      inset: 12,
      barPaddingRight: BAR_CLEAR_RIGHT,
    });
  });

  test("bar and closed dock never overlap at 64rem (pill) or narrow pane (round button)", () => {
    // At 64rem (1024px), a full bar (~550px centred) leaves >230px on the right, clearing a ~200px pill + 16px inset.
    const barW = 550;
    const pillW = 200;
    const wideLayout = dockClosedLayout(SELECTION_DOCK_PANE, true);
    const barRightWide = (SELECTION_DOCK_PANE + barW) / 2;
    const pillLeftWide = SELECTION_DOCK_PANE - wideLayout.inset - pillW;
    expect(pillLeftWide).toBeGreaterThan(barRightWide);

    // At 660px (50/50 split), the round button (44px, 12px in) sits at x=604;
    // the bar's 68px right padding bounds its right edge to <= 592px.
    const narrow = 660;
    const narrowLayout = dockClosedLayout(narrow, true);
    const roundLeft = narrow - narrowLayout.inset - 44;
    const barMaxRight = narrow - narrowLayout.barPaddingRight;
    expect(roundLeft).toBeGreaterThan(barMaxRight);
  });
});
