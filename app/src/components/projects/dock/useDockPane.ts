import { useLayoutEffect, useState } from "react";
import type { DockPane } from "@/lib/planning/dockBox";

/** Where a page with no toolbar mark has its header's foot (`PageHeader`). */
const NO_MARK = 48;
/** The panel's top sits this far under the toolbar. */
const UNDER = 2;

const same = (a: DockPane | null, b: DockPane | null) =>
  a === b || (!!a && !!b && a.width === b.width && a.height === b.height && a.top === b.top);

/**
 * The dock's pane (the column `layer` covers) in layout pixels, and where
 * its page's toolbar ends: the lowest foot of the `[data-dock-top]` marks in
 * it. Kept as the pane, the page or its toolbar change. Rectangles are read in screen pixels and
 * divided by the page zoom (the layer's drawn width over its layout width).
 * Null while the pane is hidden (a tab behind) or `on` is false.
 */
export function useDockPane(layer: HTMLElement | null, on: boolean): DockPane | null {
  const [pane, setPane] = useState<DockPane | null>(null);
  useLayoutEffect(() => {
    const el = layer;
    const column = el?.parentElement;
    if (!on || !el || !column) return;
    let frame = 0;
    const watched = new Set<Element>();
    const resize = new ResizeObserver(() => schedule());
    const measure = () => {
      frame = 0;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (!width || !height) return setPane(null);
      const box = el.getBoundingClientRect();
      const zoom = box.width / el.offsetWidth || 1;
      let top = 0;
      // A page left behind takes its toolbar with it: stop watching it.
      for (const mark of watched) {
        if (mark.isConnected) continue;
        resize.unobserve(mark);
        watched.delete(mark);
      }
      for (const mark of column.querySelectorAll("[data-dock-top]")) {
        if (!watched.has(mark)) {
          watched.add(mark);
          resize.observe(mark);
        }
        const r = mark.getBoundingClientRect();
        if (r.width || r.height) top = Math.max(top, Math.round((r.bottom - box.top) / zoom));
      }
      const next = { width, height, top: (top || NO_MARK) + UNDER };
      setPane((prev) => (same(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    resize.observe(el);
    // A page arriving (navigation, a project's tab) brings its own toolbar.
    // The dock's own rows change all through a reply, and are not the page.
    const pages = new MutationObserver((records) => {
      if (records.some((r) => !el.contains(r.target))) schedule();
    });
    pages.observe(column, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      pages.disconnect();
    };
  }, [layer, on]);
  return on ? pane : null;
}
