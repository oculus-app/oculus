import { describe, expect, test } from 'bun:test';
import type { WhiteboardElement } from '@/lib/whiteboard/model';
import { fitContentViewport, offscreenContent, viewportWorldBounds } from '@/lib/whiteboard/contentView';

const base = { stroke: '#000', fill: 'transparent', strokeWidth: 2, style: 'clean' as const, seed: 1 };
const rect = (id: string, x: number, y: number, width = 100, height = 80): WhiteboardElement => ({
  id, type: 'rectangle', x, y, width, height, ...base,
});
const size = { width: 1000, height: 800 };

describe('offscreenContent', () => {
  test('returns null for an empty board or zero-sized canvas', () => {
    expect(offscreenContent([], { x: 0, y: 0, zoom: 1 }, size)).toBeNull();
    expect(offscreenContent([rect('a', 5000, 5000)], { x: 0, y: 0, zoom: 1 }, { width: 0, height: 800 })).toBeNull();
  });

  test('returns null when any element intersects the viewport', () => {
    expect(offscreenContent([rect('a', 100, 100)], { x: 0, y: 0, zoom: 1 }, size)).toBeNull();
    // Partially overlapping the left edge still counts as visible.
    expect(offscreenContent([rect('a', -95, 200, 100, 80)], { x: 0, y: 0, zoom: 1 }, size)).toBeNull();
  });

  test('points toward the nearest element across all 8 compass directions', () => {
    const view = { x: 0, y: 0, zoom: 1 }; // viewport centre is (500, 400)
    expect(offscreenContent([rect('e', 1600, 360)], view, size)).toBe('e');
    expect(offscreenContent([rect('se', 1600, 1400)], view, size)).toBe('se');
    expect(offscreenContent([rect('s', 450, 1400)], view, size)).toBe('s');
    expect(offscreenContent([rect('sw', -700, 1400)], view, size)).toBe('sw');
    expect(offscreenContent([rect('w', -700, 360)], view, size)).toBe('w');
    expect(offscreenContent([rect('nw', -700, -600)], view, size)).toBe('nw');
    expect(offscreenContent([rect('n', 450, -600)], view, size)).toBe('n');
    expect(offscreenContent([rect('ne', 1600, -600)], view, size)).toBe('ne');
  });

  test('points toward the nearest cluster when stranded between two distant clusters', () => {
    const elements = [rect('left', -200, 360), rect('right', 5000, 360)];
    // Viewport spans x 800..1800, centre 1300: left cluster is much closer than right cluster.
    expect(offscreenContent(elements, { x: -800, y: 0, zoom: 1 }, size)).toBe('w');
    // Viewport spans x 3200..4200, centre 3700: right cluster is closer.
    expect(offscreenContent(elements, { x: -3200, y: 0, zoom: 1 }, size)).toBe('e');
  });
});

describe('fitContentViewport', () => {
  test('resets to origin for an empty board', () => {
    expect(fitContentViewport([], size)).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  test('centres and frames all elements so nothing stays off-screen', () => {
    const elements = [rect('a', -394, 171, 305, 431), rect('b', 711, 2158, 108, 350)];
    const fitted = fitContentViewport(elements, size);
    expect(offscreenContent(elements, fitted, size)).toBeNull();
    const world = viewportWorldBounds(fitted, size);
    expect(world.x).toBeLessThan(-394);
    expect(world.x + world.width).toBeGreaterThan(819);
    expect(world.y).toBeLessThan(171);
    expect(world.y + world.height).toBeGreaterThan(2508);
  });

  test('stays positive on very small panes', () => {
    const fitted = fitContentViewport([rect('a', 0, 0, 400, 300)], { width: 120, height: 120 });
    expect(fitted.zoom).toBeGreaterThanOrEqual(0.1);
    expect(Number.isFinite(fitted.x) && Number.isFinite(fitted.y)).toBe(true);
  });
});
