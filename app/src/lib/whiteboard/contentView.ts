/**
 * Whiteboard content framing and off-screen detection. A whiteboard is unbounded, so these helpers decide whether any
 * element still intersects the viewport, which compass direction points toward the nearest content when none does, and
 * what viewport frames the whole drawing.
 */
import type { WhiteboardElement, WhiteboardViewport } from './model';
import { elementBounds, selectionBounds, type Bounds } from './geometry';
import { visibleElements } from './engine';
import { WHITEBOARD_ZOOM_LIMITS } from './zoom';

export type OffscreenDirection = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export interface CanvasSize { width: number; height: number }

const OCTANTS: readonly OffscreenDirection[] = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];

/** The area of the world currently shown inside a `size` canvas under `viewport`. */
export function viewportWorldBounds(viewport: WhiteboardViewport, size: CanvasSize): Bounds {
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: size.width / viewport.zoom,
    height: size.height / viewport.zoom,
  };
}

/** A viewport that frames every element with breathing room, or the default origin when the board is empty. */
export function fitContentViewport(elements: readonly WhiteboardElement[], size: CanvasSize): WhiteboardViewport {
  const bounds = selectionBounds(elements);
  if (!bounds || size.width <= 0 || size.height <= 0) return { x: 0, y: 0, zoom: 1 };
  const innerWidth = Math.max(40, size.width - 160);
  const innerHeight = Math.max(40, size.height - 180);
  const zoom = Math.min(2, Math.max(WHITEBOARD_ZOOM_LIMITS.min, Math.min(innerWidth / Math.max(bounds.width, 1), innerHeight / Math.max(bounds.height, 1))));
  return {
    x: (size.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (size.height - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom,
  };
}

/**
 * When `elements` is non-empty and none of them intersects the viewport, returns the compass direction from the
 * viewport's centre to the nearest point of any element; returns `null` when the board is empty or anything is in view.
 */
export function offscreenContent(elements: readonly WhiteboardElement[], viewport: WhiteboardViewport, size: CanvasSize): OffscreenDirection | null {
  if (!elements.length || size.width <= 0 || size.height <= 0) return null;
  const area = viewportWorldBounds(viewport, size);
  if (visibleElements(elements, area).length > 0) return null;
  const centerX = area.x + area.width / 2;
  const centerY = area.y + area.height / 2;
  let bestDist = Infinity, bestDx = 0, bestDy = 0;
  for (const element of elements) {
    const b = elementBounds(element);
    const cx = Math.max(b.x, Math.min(centerX, b.x + b.width));
    const cy = Math.max(b.y, Math.min(centerY, b.y + b.height));
    const dx = cx - centerX, dy = cy - centerY;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) { bestDist = dist; bestDx = dx; bestDy = dy; }
  }
  const index = ((Math.round(Math.atan2(bestDy, bestDx) / (Math.PI / 4)) % 8) + 8) % 8;
  return OCTANTS[index];
}
