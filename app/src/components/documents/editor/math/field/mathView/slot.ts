import { union, type Box, type MappedBox } from "@/lib/maths/geometry";
import { inSlot } from "@/lib/maths/geometry/shape";
import type { MathField } from "@/lib/maths";
import type { MathView } from "./index";

/** Px the slot's tint reaches past its ink and caret on each side. */
const PAD = 2;

/** Whether a slot reads as a line of its own rather than a place inside
 *  the maths: a top-level row, or a cell alone in its row (`gathered`). */
function isLine(field: MathField, id: number): boolean {
  const slot = field.slots[id];
  if (slot.kind === "row") return true;
  if (slot.kind !== "cell") return false;
  return (slot.col ?? 0) === 0 && !/^\s*&/.test(field.source.slice(slot.to));
}

/** The innermost slot holding the caret that is a place inside the maths:
 *  a fraction's part, a script, a root, a bracket's inside, a cell of an
 *  aligned row or a matrix; null on a plain line. */
function caretSlot(field: MathField): number | null {
  let id: number | null = field.stopSlots[field.head] ?? null;
  while (id != null && isLine(field, id)) id = field.slots[id].parent;
  return id;
}

/** AMS `\square`'s ink in ems from its origin, measured from the glyph
 *  drawn: 0.05em in from each side of its 0.778em advance and 0.69em tall
 *  on its baseline. Canvas `measureText` reports the whole advance. */
const SQUARE = { left: 0.051, right: 0.72, ascent: 0.688 };

/** The `□` as drawn; its element's box is the AMS face's ascent and
 *  descent, far taller, and its advance is wider than the square. */
function square(item: MappedBox): Box {
  const { box, size, baseline } = item;
  return {
    left: box.left + SQUARE.left * size,
    right: box.left + SQUARE.right * size,
    top: baseline - SQUARE.ascent * size,
    bottom: baseline,
  };
}

/** The box over the slot. An empty one's is its `□`, so the tint sits
 *  evenly round it; else its atoms' ink and its own caret stops, so a slot
 *  of one short glyph is still a line tall. */
function slotBox(view: MathView, id: number): Box | null {
  const { field, layout, measured } = view;
  const slot = field.slots[id];
  if (slot.from === slot.to) {
    const mark = layout.items.find((item) => item.placeholder && item.from === slot.from);
    if (mark) return square(mark);
  }
  let box: Box | null = null;
  for (const item of layout.items) {
    if (!inSlot(item, slot) || item.ink.right <= item.ink.left) continue;
    box = box ? union(box, item.ink) : item.ink;
  }
  field.stopSlots.forEach((owner, stop) => {
    const x = measured.x[stop];
    if (owner !== id || !Number.isFinite(x)) return;
    const at = { left: x, right: x, top: measured.top[stop], bottom: measured.bottom[stop] };
    box = box ? union(box, at) : at;
  });
  return box;
}

/** Tints the slot the caret is in (`caretSlot`), so where typing lands
 *  shows: which side of an alignment point, a numerator or its
 *  denominator, a script or its base. None while a selection is drawn. */
export function drawSlot(view: MathView) {
  const { field, slotMark } = view;
  const [from, to] = field.selected;
  const id = from === to ? caretSlot(field) : null;
  const box = id == null ? null : slotBox(view, id);
  slotMark.hidden = !box;
  if (!box) return;
  slotMark.style.left = `${box.left - PAD}px`;
  slotMark.style.top = `${box.top - PAD}px`;
  slotMark.style.width = `${box.right - box.left + 2 * PAD}px`;
  slotMark.style.height = `${box.bottom - box.top + 2 * PAD}px`;
}
