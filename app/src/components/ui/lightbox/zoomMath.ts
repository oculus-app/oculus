import { MAX_ZOOM, MIN_ZOOM, SMOOTH_MS, WHEEL_GAIN, WHEEL_MAX_STEP, type Limit, type LightboxSize } from "./constants";

/**
 * The arithmetic `useZoomPan` runs on, free of the DOM so it can be tested:
 * fit, the clamp, one frame of the ease, a wheel notch, and the anchor that
 * holds the point under the pointer still while the scale changes. Positions
 * are in rect px (what `getBoundingClientRect` and `clientX` report); a
 * scroll offset is in layout px, and `s` (`zoomScale`) converts between
 * them, 1 where page zoom leaves rects unscaled.
 */

/** The zoom range: `min` is `MIN_ZOOM` unless the fit is smaller still. */
export interface ZoomRange {
  min: number;
  max: number;
}

export const DEFAULT_RANGE: ZoomRange = { min: MIN_ZOOM, max: MAX_ZOOM };

export const clampTo = (z: number, { min, max }: ZoomRange) => Math.min(max, Math.max(min, z));

/** The scale that fits `size` in a `viewW` × `viewH` box less its gutters,
 *  never above `maxFit`, before any clamp. */
export function fitScale(
  viewW: number,
  viewH: number,
  size: LightboxSize,
  gutter: { x: number; y: number },
  maxFit: number,
): number {
  const wide = (viewW - gutter.x) / size.width;
  const tall = (viewH - gutter.y) / size.height;
  return Math.min(wide, tall, maxFit);
}

/** One frame of the ease from `z` towards `to` after `dt` ms; time-based, so
 *  60Hz and 120Hz match, and it snaps when close rather than approaching
 *  forever. */
export function easeZoom(z: number, to: number, dt: number): number {
  const next = z + (to - z) * (1 - Math.exp(-dt / SMOOTH_MS));
  return Math.abs(to - next) < to * 0.0015 ? to : next;
}

/** The factor one ⌘-wheel event zooms by. `deltaMode === 1` is lines, not
 *  pixels; the cap keeps trackpad momentum from crossing the range in a frame. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const dy = deltaY * (deltaMode === 1 ? 16 : 1);
  return Math.min(WHEEL_MAX_STEP, Math.max(1 / WHEEL_MAX_STEP, Math.exp(-dy * WHEEL_GAIN)));
}

/** The content point under `p` (rect px) when the content's edge is at
 *  `edge` and it is painted at `z`: in natural px, so it holds at any scale. */
export function anchorAt(p: number, edge: number, z: number, s: number): number {
  return (p - edge) / (z * s);
}

/** How far to scroll (layout px) so content point `a`, painted at `z` with
 *  its edge now at `edge`, sits back under `p`. */
export function anchorScroll(a: number, edge: number, z: number, p: number, s: number): number {
  return (edge + a * z * s - p) / s;
}

/** Which clamp `z` is at, for greying a button. */
export function limitOf(z: number, range: ZoomRange): Limit {
  return z >= range.max ? "max" : z <= range.min ? "min" : "none";
}
