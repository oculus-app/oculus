import type { DbExternalCalendar, ExportSlot } from "@/lib/db";
import type { CalKind } from "../model";

/** A layer an Oculus calendar can carry; imported events never go out. */
export type ExportLayer = Exclude<CalKind, "external">;

export type { ExportSlot };

/** The order the three calendars are listed and made in. */
export const EXPORT_SLOTS: readonly ExportSlot[] = ["own", "classes", "deadlines"];

/** Run order: the one-way calendars first, Oculus (which pulls notes) last. */
const RUN_ORDER: readonly ExportSlot[] = ["classes", "deadlines", "own"];

/** The layers each calendar may carry. A layer is in exactly one, so a note
 *  never has two two-way copies. */
export const SLOT_LAYERS: Readonly<Record<ExportSlot, readonly ExportLayer[]>> = {
  own: ["note", "task"],
  classes: ["class", "lecture"],
  deadlines: ["due"],
};

/** What a new row of each slot sends: everything but recordings. */
export const SLOT_DEFAULT_LAYERS: Readonly<Record<ExportSlot, readonly ExportLayer[]>> = {
  own: ["note", "task"],
  classes: ["class"],
  deadlines: ["due"],
};

/** The title Rust gives each calendar (`ExportSlot::title`). */
export const SLOT_TITLE: Readonly<Record<ExportSlot, string>> = {
  own: "Oculus",
  classes: "Oculus Classes",
  deadlines: "Oculus Deadlines",
};

/** Each row's tag palette colour, the one Rust paints its calendar with. */
export const SLOT_COLOR: Readonly<Record<ExportSlot, string>> = {
  own: "indigo",
  classes: "teal",
  deadlines: "rose",
};

export function slotOfLayer(layer: ExportLayer): ExportSlot {
  return EXPORT_SLOTS.find((slot) => SLOT_LAYERS[slot].includes(layer))!;
}

/** Every export row, in run order. */
export function exportRows(calendars: readonly DbExternalCalendar[]): DbExternalCalendar[] {
  return RUN_ORDER.flatMap((slot) => slotRow(calendars, slot) ?? []);
}

export function slotRow(calendars: readonly DbExternalCalendar[], slot: ExportSlot): DbExternalCalendar | undefined {
  return calendars.find((c) => c.source === "mac" && c.role === "export" && c.export_slot === slot);
}
