import { describe, expect, test } from "bun:test";
import { DOCK_MIN, defaultDockBox, dockBounds, drawnDockBox } from "@/lib/planning/dockBox";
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
});
