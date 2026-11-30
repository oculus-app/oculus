import { union, type Box } from "@/lib/maths/geometry";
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

/** The box over the slot: its atoms' ink and its own caret stops, so an
 *  empty slot's `□` and a slot of one short glyph are still a line tall. */
function slotBox(view: MathView, id: number): Box | null {
  const { field, layout, measured } = view;
  const slot = field.slots[id];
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
