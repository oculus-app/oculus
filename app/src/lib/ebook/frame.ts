import { LINK_URL } from "./links";

/**
 * A chapter as the document its frame shows (`chapterDocument`): Rust's
 * HTML with every link rewritten to an address the frame's `load` reports
 * (`links.ts`), a policy that lets nothing load but the inlined `data:`
 * pictures, styles and the app's own fonts, and a base style under the
 * book's: the app's type and colours at zero specificity, so a book's own
 * styles win. `needsWhitePage` says when a book's colours can't be read on
 * the app's ground, and the frame then shows it on a white page.
 */

/** The app's look, read from its tokens when the frame is built. */
export interface FrameLook {
  dark: boolean;
  background: string;
  foreground: string;
  muted: string;
  brand: string;
  border: string;
  /** `@font-face` rules for the app's fonts, URLs made absolute. */
  fonts: string;
}

/** Nothing is fetched: styles and pictures are inline or `data:`; fonts
 *  may also be the app's own. */
export const CHAPTER_POLICY =
  "default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline' data:; font-src 'self' data:";

/** The attribute on the frame's `<html>` that turns the white page on. */
export const WHITE_PAGE = "data-oculus-page";

const SANS = `"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif`;
const DISPLAY = `"Manrope Variable", "Manrope", ${SANS}`;
const MONO = `ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace`;

function baseStyle(look: FrameLook): string {
  return `${look.fonts}
html,body{overflow:hidden!important}
:where(html){color-scheme:${look.dark ? "dark" : "light"};background:${look.background};color:${look.foreground};font:15px/1.65 ${SANS};-webkit-text-size-adjust:none}
:where(body){max-width:44rem;margin:0 auto;padding:28px 32px 8px}
:where(h1,h2,h3,h4,h5,h6){font-family:${DISPLAY};letter-spacing:-0.012em;line-height:1.25}
:where(a){color:${look.brand}}
:where(img,svg,video){max-width:100%;height:auto}
:where(pre,code,kbd,samp){font-family:${MONO};font-size:0.9em}
:where(table){border-collapse:collapse}
:where(td,th){border-color:${look.border}}
:where(figcaption,small){color:${look.muted}}
:where(hr){border:0;border-top:1px solid ${look.border}}
html[${WHITE_PAGE}="white"]{color-scheme:light;background:#ffffff;color:#1f1f1f}
html[${WHITE_PAGE}="white"] :where(a){color:#4a55b8}`;
}

/** The chapter's document for `srcdoc`, and each rewritten link's
 *  original `href`, by its index. */
export function chapterDocument(html: string, look: FrameLook): { doc: string; links: string[] } {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const links: string[] = [];
  for (const a of Array.from(parsed.querySelectorAll("a[href], area[href]"))) {
    links.push(a.getAttribute("href") ?? "");
    a.setAttribute("href", `${LINK_URL}${links.length - 1}`);
    a.removeAttribute("target");
  }
  for (const el of Array.from(parsed.querySelectorAll("base, meta[http-equiv], script"))) el.remove();
  const head = parsed.head;
  const policy = parsed.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", CHAPTER_POLICY);
  const style = parsed.createElement("style");
  style.textContent = baseStyle(look);
  head.insertBefore(style, head.firstChild);
  head.insertBefore(policy, head.firstChild);
  return { doc: `<!DOCTYPE html>\n${parsed.documentElement.outerHTML}`, links };
}

/** `rgb(…)`/`rgba(…)` as channels 0–255 and alpha, or null. */
function rgba(css: string): [number, number, number, number] | null {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i.exec(css);
  if (!m) return null;
  const alpha = m[4] == null ? 1 : m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
}

function luminance([r, g, b]: readonly number[]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * True when the book's text colour can't be read on its ground (computed
 * styles): a book that sets black text on no background of its own, or a
 * white page under the app's light text. The first ground that isn't
 * see-through counts, `grounds` innermost first.
 */
export function needsWhitePage(text: string, grounds: readonly string[]): boolean {
  const fg = rgba(text);
  const bg = grounds.map(rgba).find((c) => c && c[3] > 0.5);
  if (!fg || !bg) return false;
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05) < 3;
}

let fontFaces: string | null = null;

/** The app's Inter and Manrope `@font-face` rules, read once from its
 *  stylesheets with their URLs made absolute, so the frame draws the
 *  book in the app's type. Empty where a sheet can't be read. */
export function appFontFaces(): string {
  if (fontFaces != null) return fontFaces;
  const rules: string[] = [];
  for (const sheet of Array.from(document.styleSheets ?? [])) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    const base = sheet.href ?? document.baseURI;
    const walk = (items: CSSRuleList) => {
      for (const rule of Array.from(items)) {
        if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
        if (!rule.cssText.startsWith("@font-face") || !/Inter Variable|Manrope Variable/.test(rule.cssText)) continue;
        rules.push(
          rule.cssText.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (whole, _q: string, url: string) => {
            if (url.startsWith("data:")) return whole;
            try {
              return `url("${new URL(url, base).href}")`;
            } catch {
              return whole;
            }
          }),
        );
      }
    };
    walk(list);
  }
  fontFaces = rules.join("\n");
  return fontFaces;
}
