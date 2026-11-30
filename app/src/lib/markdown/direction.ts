/** Which way a block of a reply reads: its first letter decides, so Arabic or
 *  Hebrew prose runs right to left. Code and maths are passed over, since
 *  their Latin letters say nothing of the language around them. */
import type { Element, ElementContent } from "hast";

const RTL = /[\p{sc=Arabic}\p{sc=Hebrew}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}\p{sc=Adlam}]/u;
const LETTER = /\p{L}/u;
const SKIPPED = new Set(["code", "pre", "svg"]);

function isMaths(element: Element): boolean {
  const classes = element.properties.className;
  return Array.isArray(classes) && classes.some((c) => /^(katex|md-math)/.test(String(c)));
}

function firstLetter(node: ElementContent): string | undefined {
  if (node.type === "text") return LETTER.exec(node.value)?.[0];
  if (node.type !== "element" || SKIPPED.has(node.tagName) || isMaths(node)) return;
  for (const child of node.children) {
    const found = firstLetter(child);
    if (found) return found;
  }
}

/** Undefined for a block with no letters, which reads as what holds it does. */
export function blockDirection(node: Element | undefined): "ltr" | "rtl" | undefined {
  const letter = node && firstLetter(node);
  if (!letter) return;
  return RTL.test(letter) ? "rtl" : "ltr";
}
