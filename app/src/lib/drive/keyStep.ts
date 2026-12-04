/**
 * Where an arrow key takes the browser's selection, as Finder moves it. In
 * the list, ↑/↓ step through `order`; in the grid, ←/→ do, and ↑/↓ go to the
 * card in the next row up or down nearest the current one across, by where
 * the cards are drawn (the folder and file runs have different columns).
 * With nothing picked, a forward key takes the first entry and a backward
 * one the last; at an end the selection stays where it is.
 */

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export interface CardBox {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export const isArrowKey = (key: string): key is ArrowKey =>
  key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";

export function stepKey(
  arrow: ArrowKey,
  from: string | null,
  order: readonly string[],
  layout: "grid" | "list",
  boxes: () => readonly CardBox[],
): string | null {
  if (!order.length) return null;
  const forward = arrow === "ArrowDown" || arrow === "ArrowRight";
  const at = from == null ? -1 : order.indexOf(from);
  if (at < 0) return forward ? order[0] : order[order.length - 1];
  const across = arrow === "ArrowLeft" || arrow === "ArrowRight";
  if (layout === "list" && across) return null;
  if (layout === "list" || across) return order[Math.max(0, Math.min(order.length - 1, at + (forward ? 1 : -1)))];
  return rowStep(boxes(), order[at], forward) ?? order[at];
}

/** The card in the nearest row below (or above) `from`'s, closest across. */
function rowStep(boxes: readonly CardBox[], from: string, down: boolean): string | null {
  const here = boxes.find((b) => b.key === from);
  if (!here) return null;
  const mid = (b: CardBox) => b.top + b.height / 2;
  const beyond = boxes.filter((b) => (down ? b.top >= here.top + here.height / 2 : mid(b) <= here.top));
  if (!beyond.length) return null;
  const rowTop = down ? Math.min(...beyond.map((b) => b.top)) : Math.max(...beyond.map((b) => b.top));
  // Cards in one row share a top; a little slack for sub-pixel layout.
  const row = beyond.filter((b) => Math.abs(b.top - rowTop) < 4);
  const x = here.left + here.width / 2;
  const dist = (b: CardBox) => Math.abs(b.left + b.width / 2 - x);
  return row.reduce((best, b) => (dist(b) < dist(best) ? b : best)).key;
}
