import { union, type Box } from "@/lib/maths/geometry";
import { inSlot } from "@/lib/maths/geometry/shape";
import type { MathField } from "@/lib/maths";
import type { MathView } from "./index";

/** Px the cell's tint reaches past its ink and caret on each side. */
const PAD = 2;

/** The slot id of the innermost cell holding the caret, when its row has
 *  more than one cell (an `aligned` row's sides, a matrix's columns);
 *  a one-column `gathered` row needs no marking. */
function caretCell(field: MathField): number | null {
  let id: number | null = field.stopSlots[field.head] ?? null;
  while (id != null && field.slots[id].kind !== "cell") id = field.slots[id].parent;
  if (id == null) return null;
  const cell = field.slots[id];
  return (cell.col ?? 0) > 0 || /^\s*&/.test(field.source.slice(cell.to)) ? id : null;
}

/** The box over the cell: its atoms' ink and its own caret stops, so an
 *  empty cell's `□` and a cell of one short glyph are still a line tall. */
function cellBox(view: MathView, id: number): Box | null {
  const { field, layout, measured } = view;
  const cell = field.slots[id];
  let box: Box | null = null;
  for (const item of layout.items) {
    if (!inSlot(item, cell) || item.ink.right <= item.ink.left) continue;
    box = box ? union(box, item.ink) : item.ink;
  }
  field.stopSlots.forEach((slot, stop) => {
    const x = measured.x[stop];
    if (slot !== id || !Number.isFinite(x)) return;
    const at = { left: x, right: x, top: measured.top[stop], bottom: measured.bottom[stop] };
    box = box ? union(box, at) : at;
  });
  return box;
}

/** Tints the cell of an aligned row or a matrix the caret is in, so which
 *  side of an alignment point typing lands on shows; none while a
 *  selection is drawn. */
export function drawCell(view: MathView) {
  const { field, cellMark } = view;
  const [from, to] = field.selected;
  const id = from === to ? caretCell(field) : null;
  const box = id == null ? null : cellBox(view, id);
  cellMark.hidden = !box;
  if (!box) return;
  cellMark.style.left = `${box.left - PAD}px`;
  cellMark.style.top = `${box.top - PAD}px`;
  cellMark.style.width = `${box.right - box.left + 2 * PAD}px`;
  cellMark.style.height = `${box.bottom - box.top + 2 * PAD}px`;
}
