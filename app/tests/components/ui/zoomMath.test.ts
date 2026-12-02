import { describe, expect, test } from "bun:test";
import { MAX_ZOOM, MIN_ZOOM, WHEEL_MAX_STEP } from "@/components/ui/lightbox/constants";
import {
  anchorAt,
  anchorScroll,
  clampTo,
  DEFAULT_RANGE,
  easeZoom,
  fitScale,
  limitOf,
  wheelFactor,
} from "@/components/ui/lightbox/zoomMath";

// The arithmetic the lightbox and the picture viewer share (`useZoomPan`).

describe("fit", () => {
  const gutter = { x: 48, y: 48 };

  test("takes the tighter side, less the gutter", () => {
    // A 4032 × 3024 photo in a 700 × 900 pane: the width binds.
    expect(fitScale(700, 900, { width: 4032, height: 3024 }, gutter, 1)).toBeCloseTo((700 - 48) / 4032, 6);
    // A tall scan in a wide pane: the height binds.
    expect(fitScale(1200, 600, { width: 1000, height: 3000 }, gutter, 1)).toBeCloseTo((600 - 48) / 3000, 6);
  });

  test("never enlarges past the cap", () => {
    expect(fitScale(1200, 900, { width: 64, height: 64 }, gutter, 1)).toBe(1);
    expect(fitScale(1200, 900, { width: 64, height: 64 }, gutter, 2.5)).toBe(2.5);
  });

  test("a huge scan's fit may sit under the usual floor, which the viewer lowers to it", () => {
    const fit = fitScale(600, 800, { width: 12_000, height: 16_000 }, gutter, 1);
    expect(fit).toBeLessThan(MIN_ZOOM);
    expect(clampTo(fit, DEFAULT_RANGE)).toBe(MIN_ZOOM);
    expect(clampTo(fit, { min: Math.min(MIN_ZOOM, fit), max: MAX_ZOOM })).toBe(fit);
  });
});

describe("the clamp and its limit", () => {
  test("holds the range and names the end reached", () => {
    expect(clampTo(20, DEFAULT_RANGE)).toBe(MAX_ZOOM);
    expect(clampTo(0.01, DEFAULT_RANGE)).toBe(MIN_ZOOM);
    expect(clampTo(1, DEFAULT_RANGE)).toBe(1);
    expect(limitOf(MAX_ZOOM, DEFAULT_RANGE)).toBe("max");
    expect(limitOf(MIN_ZOOM, DEFAULT_RANGE)).toBe("min");
    expect(limitOf(1, DEFAULT_RANGE)).toBe("none");
  });
});

describe("the ease", () => {
  test("moves part way per frame, the same over time at 60Hz and 120Hz, and lands exactly", () => {
    const at60 = easeZoom(easeZoom(1, 2, 16), 2, 16);
    const at120 = [8, 8, 8, 8].reduce((z, dt) => easeZoom(z, 2, dt), 1);
    expect(at60).toBeGreaterThan(1);
    expect(at60).toBeLessThan(2);
    expect(at120).toBeCloseTo(at60, 9);
    expect(easeZoom(1.9995, 2, 16)).toBe(2);
  });
});

describe("a ⌘-wheel notch", () => {
  test("zooms in on a scroll up, out on a scroll down, capped per event", () => {
    expect(wheelFactor(-120, 0)).toBeGreaterThan(1);
    expect(wheelFactor(120, 0)).toBeLessThan(1);
    expect(wheelFactor(-100_000, 0)).toBe(WHEEL_MAX_STEP);
    expect(wheelFactor(100_000, 0)).toBe(1 / WHEEL_MAX_STEP);
    // Lines count as 16px.
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-48, 0), 9);
  });
});

describe("the anchor", () => {
  test("keeps the point under the pointer still across a zoom", () => {
    // Content edge at x=100 painted at 0.5; the pointer at 300 is natural px 400.
    const a = anchorAt(300, 100, 0.5, 1);
    expect(a).toBe(400);
    // At 1× with the edge unmoved, that point is at 500: scroll 200 right.
    expect(anchorScroll(a, 100, 1, 300, 1)).toBe(200);
    // After scrolling by it, the edge is at -100 and the point is back at 300.
    expect(-100 + a * 1).toBe(300);
  });

  test("converts rect px to scroll px when page zoom scales rects", () => {
    // The same scene with every rect scaled by 1.3: the point and the scroll
    // (layout px) come out as unscaled.
    const s = 1.3;
    const a = anchorAt(300 * s, 100 * s, 0.5, s);
    expect(a).toBeCloseTo(400, 9);
    expect(anchorScroll(a, 100 * s, 1, 300 * s, s)).toBeCloseTo(200, 9);
  });
});
