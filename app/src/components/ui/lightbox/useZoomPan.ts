import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { zoomScale } from "@/lib/ui/scrollAnchor";
import { GESTURE_IDLE_MS, MAX_ZOOM, MIN_ZOOM, STEP, type Limit, type LightboxSize } from "./constants";
import {
  anchorAt,
  anchorScroll,
  clampTo,
  easeZoom,
  fitScale,
  limitOf,
  wheelFactor,
  type ZoomRange,
} from "./zoomMath";

/**
 * Zoom and pan for something drawn at a natural `size` inside a scroller: the
 * lightbox's and the picture viewer's one engine (docs/ui.md). Panning is the
 * scroller's own scroll; the scale is either a `transform` on a host of
 * natural size (`scaleBy: "transform"`, for live DOM such as a diagram) or
 * the host's own size (`"size"`, for an `<img>`, which then draws at the size
 * shown rather than at its natural size). Every input moves a target the
 * painted scale eases towards, so bursts compose; the point under the
 * pointer holds still. Zoom lives in refs: a frame renders no React.
 */
export interface ZoomPanOptions {
  size: LightboxSize;
  /** Room left around the content at fit, in px. */
  gutter: { x: number; y: number };
  /** The fit never enlarges past this. */
  maxFit: number;
  scaleBy: "transform" | "size";
  /** Zoom out as far as the fit when it is below `MIN_ZOOM` (a huge scan). */
  floorAtFit?: boolean;
  /** A resize of the scroller re-fits when the view is at fit. */
  refitOnResize?: boolean;
  /** A press on a match selects text instead of starting a pan. */
  selectableSelector?: string;
}

const percent = (z: number) => `${Math.round(z * 100)}%`;

/** Rect px per layout px (`zoomScale`): 1 unless page zoom scales rects.
 *  `offsetWidth` is rounded, so a gap under a pixel is that rounding, not a
 *  scale; read as one it would throw a far anchor off by pixels. */
const rectScale = (el: HTMLElement) => {
  const rect = el.getBoundingClientRect().width;
  return Math.abs(rect - el.offsetWidth) <= 1 ? 1 : zoomScale(rect, el.offsetWidth);
};

export function useZoomPan({
  size,
  gutter,
  maxFit,
  scaleBy,
  floorAtFit = false,
  refitOnResize = false,
  selectableSelector,
}: ZoomPanOptions) {
  const scroller = useRef<HTMLDivElement>(null);
  /** The layout box, sized `natural × zoom` so the scroll extent is right. */
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  /** The percentage, written directly by `paint`. */
  const readoutEl = useRef<HTMLSpanElement | null>(null);

  // `target` is what input asked for, `current` what the smoother has eased
  // to, `painted` what the DOM shows — the scale every rect is measured in.
  const target = useRef(1);
  const current = useRef(1);
  const painted = useRef<number | null>(null);
  const fit = useRef(1);
  const range = useRef<ZoomRange>({ min: MIN_ZOOM, max: MAX_ZOOM });

  const [limit, setLimit] = useState<Limit>("none");
  /** The content overflows the scroller, so a drag pans it. */
  const [pannable, setPannable] = useState(false);

  // The point (natural px) to hold still at screen position (px, py);
  // scale-free, so it is re-applied every frame of the ease.
  const anchor = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const raf = useRef<number | null>(null);
  const stamp = useRef<number | null>(null);

  /** Measures fit and, with `floorAtFit`, lowers the floor to it. */
  const { x: gutterX, y: gutterY } = gutter;
  const measureFit = useCallback(() => {
    const el = scroller.current;
    if (!el) return 1;
    const raw = fitScale(el.clientWidth, el.clientHeight, size, { x: gutterX, y: gutterY }, maxFit);
    range.current = { min: floorAtFit ? Math.min(MIN_ZOOM, raw) : MIN_ZOOM, max: MAX_ZOOM };
    return clampTo(raw, range.current);
  }, [size, gutterX, gutterY, maxFit, floorAtFit]);

  /** Put a scale on screen and apply the anchor. The only DOM writer for a
   *  zoom; React never owns these properties. */
  const paint = useCallback(
    (z: number) => {
      const el = scroller.current;
      const layout = box.current;
      const content = host.current;
      if (!el || !layout || !content) return;
      layout.style.width = `${size.width * z}px`;
      layout.style.height = `${size.height * z}px`;
      if (scaleBy === "transform") content.style.transform = `scale(${z})`;
      else {
        content.style.width = `${size.width * z}px`;
        content.style.height = `${size.height * z}px`;
      }
      painted.current = z;

      const a = anchor.current;
      if (a) {
        // Measure where the anchor landed and correct by the difference —
        // robust to `m-auto` collapsing and the gutter, which a computed
        // offset would get wrong as the content crosses the scroller's size.
        const rect = content.getBoundingClientRect();
        const s = rectScale(el);
        el.scrollLeft += anchorScroll(a.x, rect.left, z, a.px, s);
        el.scrollTop += anchorScroll(a.y, rect.top, z, a.py, s);
      }

      if (readoutEl.current) readoutEl.current.textContent = percent(z);
      const at = limitOf(z, range.current);
      setLimit((was) => (was === at ? was : at));
      const pans = el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
      setPannable((was) => (was === pans ? was : pans));
    },
    [size.width, size.height, scaleBy],
  );

  /** A callback ref, so a readout mounted after the last paint (moved into
   *  another row) starts with the size rather than empty. */
  const readout = useCallback((el: HTMLSpanElement | null) => {
    readoutEl.current = el;
    if (el && painted.current != null) el.textContent = percent(painted.current);
  }, []);

  const stop = useCallback(() => {
    if (raf.current != null) cancelAnimationFrame(raf.current);
    raf.current = null;
    stamp.current = null;
  }, []);

  const run = useCallback(() => {
    if (raf.current != null) return;
    const tick = (ts: number) => {
      raf.current = null;
      const dt = stamp.current == null ? 16 : Math.min(64, ts - stamp.current);
      stamp.current = ts;
      const to = target.current;
      const z = easeZoom(current.current, to, dt);
      current.current = z;
      paint(z);
      if (z !== to) raf.current = requestAnimationFrame(tick);
      else {
        stamp.current = null;
        anchor.current = null;
      }
    };
    raf.current = requestAnimationFrame(tick);
  }, [paint]);

  useEffect(() => stop, [stop]);

  /** Zoom holding `(clientX, clientY)` still (the scroller's centre if
   *  omitted). Callers compose on `target`, not the painted zoom, so bursts
   *  add up. */
  const requestZoom = useCallback(
    (next: number, clientX?: number, clientY?: number) => {
      const el = scroller.current;
      const content = host.current;
      // `painted`, not `current`: the rects below are in the on-screen scale.
      const now = painted.current;
      if (!el || !content || now == null) return;
      const wanted = clampTo(next, range.current);
      if (wanted === target.current) return;
      const view = el.getBoundingClientRect();
      const px = clientX ?? view.left + view.width / 2;
      const py = clientY ?? view.top + view.height / 2;
      const rect = content.getBoundingClientRect();
      const s = rectScale(el);
      anchor.current = { x: anchorAt(px, rect.left, now, s), y: anchorAt(py, rect.top, now, s), px, py };
      target.current = wanted;
      run();
    },
    [run],
  );

  /** Back to fit, at the start of the scroll. */
  const reset = useCallback(() => {
    const next = measureFit();
    fit.current = next;
    anchor.current = null;
    target.current = next;
    current.current = next;
    stop();
    paint(next);
    const el = scroller.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [measureFit, paint, stop]);

  // Fit before first paint, and only on mount — `reset` is also the Fit button.
  useLayoutEffect(() => {
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Zoom gestures. WKWebView reports a pinch both as `gesture*` events and as
  // synthesized `ctrlKey` wheels; while `gestureActive`, the wheel path is
  // ignored so the pinch isn't applied twice. Plain scrolling is the pan.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let pinchBase = 1;
    let gestureActive = false;
    let idle: number | null = null;

    const keepAlive = () => {
      if (idle != null) clearTimeout(idle);
      idle = window.setTimeout(() => {
        gestureActive = false;
        idle = null;
      }, GESTURE_IDLE_MS);
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (gestureActive) return;
      requestZoom(target.current * wheelFactor(e.deltaY, e.deltaMode), e.clientX, e.clientY);
    };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureActive = true;
      pinchBase = target.current;
      keepAlive();
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as unknown as { scale: number; clientX: number; clientY: number };
      keepAlive();
      // `scale` is cumulative for the gesture, not a delta.
      if (g.scale) requestZoom(pinchBase * g.scale, g.clientX, g.clientY);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gestureActive = false;
      if (idle != null) clearTimeout(idle);
      idle = null;
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    el.addEventListener("gestureend", onGestureEnd);
    return () => {
      if (idle != null) clearTimeout(idle);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
    };
  }, [requestZoom]);

  // A resize re-measures fit; the view stays where it is unless it was at
  // fit and `refitOnResize` asks to follow.
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const atFit = Math.abs(target.current - fit.current) < 0.001;
      if (refitOnResize && atFit) reset();
      else fit.current = measureFit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureFit, reset, refitOnResize]);

  // Drag to pan, on pointer events (see docs/ui.md: HTML5 drag).
  const drag = useRef<{ x: number; y: number; left: number; top: number; s: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = scroller.current;
    if (!el) return;
    if (selectableSelector && (e.target as Element).closest?.(selectableSelector)) return;
    // Stops a selection-drag and an `<img>`'s native drag; it also cancels
    // the focus move, so focus the canvas by hand.
    e.preventDefault();
    el.focus();
    // An in-flight ease must stop re-anchoring against the pan.
    anchor.current = null;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, s: rectScale(el) };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const el = scroller.current;
    const d = drag.current;
    if (!el || !d) return;
    el.scrollLeft = d.left - (e.clientX - d.x) / d.s;
    el.scrollTop = d.top - (e.clientY - d.y) / d.s;
  };
  const endDrag = (e: React.PointerEvent) => {
    drag.current = null;
    setDragging(false);
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
  };

  const zoomIn = () => requestZoom(target.current * STEP);
  const zoomOut = () => requestZoom(target.current / STEP);

  // + − 0; arrows fall through to the scroller.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomIn();
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomOut();
    } else if (e.key === "0") {
      e.preventDefault();
      reset();
    }
  };

  // Double-click toggles fit ↔ 100% at the pointer.
  const onDoubleClick = (e: React.MouseEvent) => {
    if (Math.abs(target.current - fit.current) < 0.01) requestZoom(1, e.clientX, e.clientY);
    else reset();
  };

  return {
    scroller,
    box,
    host,
    readout,
    limit,
    pannable,
    dragging,
    zoomIn,
    zoomOut,
    reset,
    handlers: {
      onKeyDown,
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onDoubleClick,
    },
  };
}
