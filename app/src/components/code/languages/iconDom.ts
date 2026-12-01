import type { LanguageMark } from "./marks";

const SVG = "http://www.w3.org/2000/svg";

/** Phosphor's FileCode (regular), for a language with no mark. */
const FILE_CODE =
  "M181.66,146.34a8,8,0,0,1,0,11.32l-24,24a8,8,0,0,1-11.32-11.32L164.69,152l-18.35-18.34a8,8,0,0,1,11.32-11.32Zm-72-24a8,8,0,0,0-11.32,0l-24,24a8,8,0,0,0,0,11.32l24,24a8,8,0,0,0,11.32-11.32L91.31,152l18.35-18.34A8,8,0,0,0,109.66,122.34ZM216,88V216a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V40A16,16,0,0,1,56,24h96a8,8,0,0,1,5.66,2.34l56,56A8,8,0,0,1,216,88Zm-56-8h28.69L160,51.31Zm40,136V96H152a8,8,0,0,1-8-8V40H56V216H200Z";

/** `LanguageIcon` as a DOM node, for a CodeMirror widget built without React. */
export function languageIconElement(mark: LanguageMark | null, className: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  const size = mark?.size ?? 256;
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  for (const { d, fill } of mark?.paths ?? [{ d: FILE_CODE, fill: null }]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", fill ?? "currentColor");
    svg.append(path);
  }
  return svg;
}
