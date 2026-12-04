import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/** What each icon seen so far is drawn through, by its data URL: a mask's
 *  image when it is a one-colour drawing, null when it is drawn as it is. */
const masks = new Map<string, string | null>();

/** Twice a row glyph's 16px at a 2x display. */
const SIDE = 64;
const CLEAR = 48;
const GREY = 24;

/**
 * A drawing in black or white only was made for one ground and vanishes on
 * the other, so it is redrawn in the text colour through a mask: its own
 * alpha when its ground is clear (a black glyph on nothing), or, when it is
 * opaque (black on a white tile), how far each pixel is from the corner's
 * shade. Anything with a hue, or with greys on a clear ground, is null.
 */
function maskFor(image: HTMLImageElement, src: string): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIDE;
  canvas.height = SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, SIDE, SIDE);
  const pixels = ctx.getImageData(0, 0, SIDE, SIDE);
  const { data } = pixels;
  let dark = 0;
  let light = 0;
  let mid = 0;
  let clear = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < CLEAR) {
      clear++;
      continue;
    }
    const max = Math.max(data[i], data[i + 1], data[i + 2]);
    const min = Math.min(data[i], data[i + 1], data[i + 2]);
    if (max - min > GREY) return null;
    if (max < 72) dark++;
    else if (min > 184) light++;
    else mid++;
  }
  if (dark + light === 0) return null;
  if (clear > 0) return mid === 0 && (dark === 0 || light === 0) ? src : null;
  if (dark === 0 || light === 0) return null;
  const ground = data[0];
  const reach = Math.max(ground, 255 - ground);
  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = Math.round((Math.abs(data[i] - ground) / reach) * 255);
    data[i] = data[i + 1] = data[i + 2] = 0;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL("image/png");
}

function useMask(src: string): string | null {
  const [mask, setMask] = useState(() => masks.get(src) ?? null);
  useEffect(() => {
    const cached = masks.get(src);
    if (cached !== undefined) {
      setMask(cached);
      return;
    }
    let live = true;
    const image = new Image();
    image.onload = () => {
      let result: string | null = null;
      try {
        result = maskFor(image, src);
      } catch {
        // An image the canvas cannot read back is drawn as it is.
      }
      masks.set(src, result);
      if (live) setMask(result);
    };
    image.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return mask;
}

/**
 * The icon a plugin or a skill ships (`icon`, a data URL), at a row glyph's
 * 16px. A coloured one is drawn as it is. A black or white drawing (Vercel's
 * triangle) is drawn in the text colour through `maskFor`'s mask, so it
 * reads on any theme. Off, either is dimmed.
 */
export function ShippedIcon({ src, on }: { src: string; on: boolean }) {
  const image = useMask(src);
  if (image) {
    const mask = `url("${image}") center / contain no-repeat`;
    return (
      <span
        aria-hidden
        style={{ mask, WebkitMask: mask }}
        className={cn("size-4 shrink-0 bg-current", on ? "text-foreground/80" : "text-muted-foreground/60")}
      />
    );
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      className={cn("size-4 shrink-0 object-contain select-none", !on && "opacity-50 grayscale")}
    />
  );
}
