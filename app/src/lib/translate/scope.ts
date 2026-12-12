/**
 * Where a selection is, for the right-click menu that translates it
 * (docs/ui.md#translating-a-selection). Only content translates: a selection
 * counts when its nearest enclosing block marked `data-selectable` holds it
 * whole, never app chrome. A selection inside a code block, a `CodeText` or a
 * `CodeEditor` is code, and is explained rather than translated.
 *
 * The walkers take structural nodes rather than the DOM's, so the unit tests
 * need no document.
 */

export interface NodeLike {
  nodeType: number;
  parentNode: NodeLike | null;
}

export interface ElementLike extends NodeLike {
  tagName: string;
  hasAttribute(name: string): boolean;
  classList: { contains(name: string): boolean };
}

const ELEMENT = 1;

function isElement(node: NodeLike): node is ElementLike {
  return node.nodeType === ELEMENT;
}

/** A block of code: a `<pre>` (a fence, `CodeText`), `CodeBlock`'s box or a
 *  CodeMirror editor. Inline `<code>` is prose, so a sentence is translated. */
export function isCodeElement(el: ElementLike): boolean {
  return el.tagName.toUpperCase() === "PRE" || el.hasAttribute("data-code-block") || el.classList.contains("cm-editor");
}

export type SelectionKind = "prose" | "code";

/**
 * What `node` (where a selection starts or ends) sits in: null outside any
 * `data-selectable` block, otherwise whether code encloses it on the way up
 * to that block.
 */
export function selectionKind(node: NodeLike | null): SelectionKind | null {
  let kind: SelectionKind = "prose";
  for (let at = node; at; at = at.parentNode) {
    if (!isElement(at)) continue;
    if (isCodeElement(at)) kind = "code";
    if (at.hasAttribute("data-selectable")) return kind;
  }
  return null;
}

/**
 * A selection from `start` to `end`. Each end must sit in a `data-selectable`
 * block, so a drag from content out into chrome translates nothing, while one
 * across a virtualised list's rows (each its own block) does. It is code only
 * when both ends are.
 */
export function rangeKind(start: NodeLike | null, end: NodeLike | null): SelectionKind | null {
  const from = selectionKind(start);
  const to = selectionKind(end);
  if (!from || !to) return null;
  return from === "code" && to === "code" ? "code" : "prose";
}

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Whether a point lies within `slack` px of any of `rects`: a right-click
 *  on the selected text, not on the page beside it. */
export function pointInRects(x: number, y: number, rects: Iterable<RectLike>, slack = 2): boolean {
  for (const r of rects) {
    if (x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack) return true;
  }
  return false;
}

/** A selection the menu can act on: its text, kind and where its last line is. */
export interface Captured {
  text: string;
  kind: SelectionKind;
  /** The selection's last line, which the window opens under. */
  rect: RectLike;
}

/** The selection under a right-click at (`x`, `y`), or null when the click is
 *  elsewhere: no selection, an empty one, one outside content, or a point
 *  off the selected text. */
export function captureSelection(selection: Selection | null, x: number, y: number): Captured | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const range = selection.getRangeAt(0);
  const kind = rangeKind(range.startContainer, range.endContainer);
  if (!kind) return null;
  const rects = Array.from(range.getClientRects());
  if (!pointInRects(x, y, rects)) return null;
  const last = rects[rects.length - 1];
  return { text, kind, rect: { left: last.left, right: last.right, top: last.top, bottom: last.bottom } };
}
