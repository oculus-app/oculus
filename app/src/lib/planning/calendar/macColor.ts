import type { TagColor } from "@/lib/planning/projects/tags";

/** Tag palette sRGB hexes from `app/src/styles/colors.css`. */
const TAG_PALETTE_HEX: Record<TagColor, string> = {
  slate: "#7b8494",
  indigo: "#5e6ad2",
  green: "#3f9b6e",
  amber: "#c98a1c",
  rose: "#d0586f",
  purple: "#8f63c9",
  teal: "#2f9a9a",
  orange: "#d9712f",
};

interface Oklab {
  l: number;
  a: number;
  b: number;
}

/** Below this OKLab chroma, a colour reads as neutral grey and maps to slate. */
const ACHROMATIC_CHROMA = 0.035;

function parseHex(hex: string): [number, number, number] | null {
  const s = hex.trim().replace(/^#/, "");
  if (s.length === 3 && /^[0-9a-fA-F]{3}$/.test(s)) {
    return [
      parseInt(s[0] + s[0], 16) / 255,
      parseInt(s[1] + s[1], 16) / 255,
      parseInt(s[2] + s[2], 16) / 255,
    ];
  }
  if (s.length === 6 && /^[0-9a-fA-F]{6}$/.test(s)) {
    return [
      parseInt(s.slice(0, 2), 16) / 255,
      parseInt(s.slice(2, 4), 16) / 255,
      parseInt(s.slice(4, 6), 16) / 255,
    ];
  }
  return null;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgbToOklab(r: number, g: number, b: number): Oklab {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

const CHROMATIC_PALETTE: readonly { key: TagColor; lab: Oklab }[] = (
  Object.entries(TAG_PALETTE_HEX) as [TagColor, string][]
)
  .filter(([key]) => key !== "slate")
  .map(([key, hex]) => {
    const [r, g, b] = parseHex(hex)!;
    return { key, lab: rgbToOklab(r, g, b) };
  });

/**
 * Maps an sRGB `#rrggbb` calendar colour (from EventKit) to the nearest key in
 * `TAG_COLORS` using OKLab perceptual distance. Neutral greys and invalid
 * inputs map to `slate`; lightness is weighted down so vivid OS calendar
 * hues still match their muted palette counterparts.
 */
export function nearestTagColor(hex: string | null | undefined): TagColor {
  if (!hex) return "slate";
  const rgb = parseHex(hex);
  if (!rgb) return "slate";
  const lab = rgbToOklab(rgb[0], rgb[1], rgb[2]);
  if (Math.hypot(lab.a, lab.b) < ACHROMATIC_CHROMA) return "slate";

  let best: TagColor = "slate";
  let bestDist = Infinity;
  for (const entry of CHROMATIC_PALETTE) {
    const dl = lab.l - entry.lab.l;
    const da = lab.a - entry.lab.a;
    const db = lab.b - entry.lab.b;
    const dist = 0.4 * dl * dl + da * da + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      best = entry.key;
    }
  }
  return best;
}
