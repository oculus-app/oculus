/**
 * Where a floating panel sits in its pane (`FloatingFrame`): held inside it,
 * moved by its header, resized from any edge or corner. Pure, in the pane's
 * layout pixels, which page zoom does not scale. docs/ui.md, "A floating
 * panel moves and resizes inside its pane".
 */

/** A panel's place and size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A stored value that reads as a box. */
export const isBox = (b: unknown): b is Box =>
  !!b && typeof b === "object" && ["x", "y", "w", "h"].every((k) => Number.isFinite((b as Record<string, unknown>)[k]));

export interface Size {
  w: number;
  h: number;
}

/** The pane a panel floats in: its size, the highest a panel's top may sit
 *  (under a header or toolbar) and the lowest its foot may reach (above a
 *  message box or the pane's foot). */
export interface Bounds {
  width: number;
  height: number;
  top: number;
  bottom: number;
}

/** What a panel keeps clear of the pane's left and right sides. */
export const EDGE = 8;

export const HANDLES = ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const;
export type Handle = (typeof HANDLES)[number];

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** `box` held inside the pane, shrunk where the pane is smaller, to no less
 *  than `min`. */
export function clampBox(box: Box, pane: Bounds, min: Size): Box {
  const w = within(box.w, min.w, pane.width - EDGE * 2);
  const h = within(box.h, min.h, pane.bottom - pane.top);
  return {
    w,
    h,
    x: within(box.x, EDGE, pane.width - w - EDGE),
    y: within(box.y, pane.top, pane.bottom - h),
  };
}

/** `box` dragged by `(dx, dy)`: moved by its header, or resized from an edge
 *  or corner, the opposite side staying put. */
export function dragBox(box: Box, by: Handle | "move", dx: number, dy: number, pane: Bounds, min: Size): Box {
  if (by === "move") return clampBox({ ...box, x: box.x + dx, y: box.y + dy }, pane, min);
  let left = box.x;
  let top = box.y;
  let right = box.x + box.w;
  let bottom = box.y + box.h;
  if (by.includes("w")) left = Math.min(Math.max(EDGE, left + dx), right - min.w);
  if (by.includes("e")) right = Math.max(Math.min(pane.width - EDGE, right + dx), left + min.w);
  if (by.includes("n")) top = Math.min(Math.max(pane.top, top + dy), bottom - min.h);
  if (by.includes("s")) bottom = Math.max(Math.min(pane.bottom, bottom + dy), top + min.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}
