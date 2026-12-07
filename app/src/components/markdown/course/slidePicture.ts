/**
 * A slide figure's picture: the page rasterised once by the PDF viewer's own
 * renderer (`renderPage`, behind the viewer's renders) and kept for the
 * session as a PNG blob URL, as `PdfThumb` keeps a card's first page. Keyed
 * by path, page and pixel size, so a row that scrolls away and back, or a
 * reply drawn again when it commits, shows it without rendering again.
 */
import { useEffect, useState, type RefObject } from "react";
import { PictureCache, Skipped } from "@/components/drive/thumbs/pictureCache";
import { rasterSize, renderPage } from "@/lib/pdf/pdfRender";
import type { PdfPageSize } from "@/lib/pdf/pdfView";
import { scrollParent } from "@/lib/ui/scrollAnchor";

/** A page box's widest, in CSS pixels: the figure's 571 less its border. */
export const PAGE_BOX_WIDTH = 569;

/** The box is never taller than a 4:3 slide's; a narrower page (a portrait
 *  one) is letterboxed in it, never cropped. */
const TALLEST = 4 / 3;

/** A page box's shape: the page's own, or 16:9 (a clip frame's) until its
 *  size is known. */
export function boxRatio(size: PdfPageSize | undefined): number {
  if (!size || size.width <= 0 || size.height <= 0) return 16 / 9;
  return Math.max(size.width / size.height, TALLEST);
}

/** The raster for `size` filling the widest box at `dpr`, within the
 *  renderer's limits. Always the widest box, not the column, so a narrow
 *  column scales it down and a resize never renders again. */
export function slideRaster(size: PdfPageSize, dpr: number): { width: number; height: number } {
  const ratio = size.width / size.height;
  const boxHeight = PAGE_BOX_WIDTH / boxRatio(size);
  const css = ratio >= boxRatio(size) ? { w: PAGE_BOX_WIDTH, h: PAGE_BOX_WIDTH / ratio } : { w: boxHeight * ratio, h: boxHeight };
  return rasterSize(Math.round(css.w * dpr), Math.round(css.h * dpr));
}

/** About 300 KB a page as PNG. */
const pictures = new PictureCache<string>(60, (url) => URL.revokeObjectURL(url));
/** Renders that failed this session, so a remounted figure doesn't ask again. */
const failed = new Set<string>();

const keyOf = (path: string, page: number, width: number, height: number) => `${path}\u0000${page}\u0000${width}x${height}`;

function draw(path: string, page: number, width: number, height: number, live: () => boolean): Promise<string> {
  return pictures.load(
    keyOf(path, page, width, height),
    async (anyLive) => {
      const image = await renderPage(path, page, width, height, anyLive, { behind: true });
      if (!image) throw new Skipped();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")?.putImageData(image, 0, 0);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
      if (!blob) throw new Error("encode failed");
      return URL.createObjectURL(blob);
    },
    live,
  );
}

/**
 * The picture of `page` once drawn (a blob URL), "failed" when the render
 * failed, or null before. It is drawn only while `near` (the figure on or
 * near the screen); a figure that leaves before its turn gives it up.
 */
export function useSlidePicture(
  path: string | null,
  page: number,
  size: PdfPageSize | undefined,
  near: boolean,
): string | "failed" | null {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const raster = size ? slideRaster(size, dpr) : null;
  const key = path && raster ? keyOf(path, page, raster.width, raster.height) : null;
  const [drawn, setDrawn] = useState<{ key: string; url: string | "failed" } | null>(null);
  const kept = key ? pictures.peek(key) : undefined;

  useEffect(() => {
    if (!key || !path || !raster || !near || kept) return;
    if (failed.has(key)) {
      setDrawn({ key, url: "failed" });
      return;
    }
    let live = true;
    draw(path, page, raster.width, raster.height, () => live).then(
      (url) => live && setDrawn({ key, url }),
      (error) => {
        if (error instanceof Skipped) return;
        console.warn("slide render failed", path, page, error);
        failed.add(key);
        if (live) setDrawn({ key, url: "failed" });
      },
    );
    return () => {
      live = false;
    };
    // `raster` is the key's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, near, kept]);

  if (!key) return null;
  if (kept) return kept;
  if (failed.has(key)) return "failed";
  return drawn?.key === key ? drawn.url : null;
}

/** Whether `ref` is on screen or within the timeline's 200px of it, inside
 *  its scroller: when a figure may ask for its render. */
export function useNearScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => setNear(entries[entries.length - 1].isIntersecting),
      { root: scrollParent(el), rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return near;
}

/** Tests: forget every picture and failure. */
export function resetSlidePictures() {
  failed.clear();
}
