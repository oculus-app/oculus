import type { DbExternalCalendar } from "@/lib/db";
import { parseExportLayers, storedExportLayers } from "./desired";
import type { ExportIo } from "./run";
import { SLOT_COLOR, SLOT_TITLE, slotOfLayer, slotRow, type ExportLayer, type ExportSlot } from "./slots";

/** Whether an Oculus row still stores a layer another calendar carries: an
 *  install from before the three calendars, or a split that failed. */
export function hasLegacyLayers(row: DbExternalCalendar): boolean {
  return row.export_slot === "own" && storedExportLayers(row.export_layers, "own").some((l) => slotOfLayer(l) !== "own");
}

/** What a row sends this run: its slot's layers, and on Oculus a layer from
 *  before the split whose calendar has no row yet, so each layer goes to one
 *  calendar. */
export function effectiveLayers(row: DbExternalCalendar, rows: readonly DbExternalCalendar[]): ExportLayer[] {
  const slot = row.export_slot!;
  if (slot !== "own") return parseExportLayers(row.export_layers, slot);
  return storedExportLayers(row.export_layers, "own").filter((l) => {
    const home = slotOfLayer(l);
    return home === "own" || !slotRow(rows, home);
  });
}

/** Cuts `slot`'s layers from the Oculus row's stored ones, so a layer from
 *  before the split never brings back a calendar that is off or sends twice.
 *  Run it under `exclusive`. */
export async function cutFromOwn(
  io: Pick<ExportIo, "listCalendars" | "updateCalendar">,
  slot: ExportSlot,
): Promise<void> {
  const own = slotRow(await io.listCalendars(), "own");
  if (!own || slot === "own") return;
  const stored = storedExportLayers(own.export_layers, "own");
  const kept = stored.filter((l) => slotOfLayer(l) !== slot);
  if (kept.length !== stored.length) await io.updateCalendar(own.id, { exportLayers: kept });
}

/** Makes a slot's calendar in Calendar and its export row. Run it under
 *  `exclusive`, or an import listing could add the calendar as an Off row. */
export async function makeSlotCalendar(
  io: Pick<ExportIo, "createCalendar" | "insertCalendar">,
  slot: ExportSlot,
  layers: readonly ExportLayer[],
): Promise<void> {
  const made = await io.createCalendar(slot);
  await io.insertCalendar({
    source: "mac",
    externalId: made.identifier,
    name: made.title.trim() || SLOT_TITLE[slot],
    account: made.account.trim() || null,
    color: SLOT_COLOR[slot],
    role: "export",
    agentVisible: false,
    exportLayers: [...layers],
    exportSlot: slot,
  });
}

/**
 * Moves the layers an Oculus row stores for another calendar into that
 * calendar: makes it with exactly those layers when no row holds its slot,
 * then cuts them from Oculus. A calendar that can't be made leaves its layers
 * on Oculus, which keeps sending them, and the next run tries again. No
 * mapping or note is touched: the copies leave Oculus's set, so its push
 * deletes them, and the new calendar's push creates them.
 */
export async function splitLegacyLayers(
  io: Pick<ExportIo, "exclusive" | "listCalendars" | "createCalendar" | "insertCalendar" | "updateCalendar">,
): Promise<{ error: unknown } | null> {
  return io.exclusive(async () => {
    const rows = await io.listCalendars();
    const own = slotRow(rows, "own");
    if (!own) return null;
    let stored = storedExportLayers(own.export_layers, "own");
    let failure: { error: unknown } | null = null;
    for (const slot of ["classes", "deadlines"] as const) {
      const moving = stored.filter((l) => slotOfLayer(l) === slot);
      if (moving.length === 0) continue;
      if (!slotRow(rows, slot)) {
        try {
          await makeSlotCalendar(io, slot, moving);
        } catch (error) {
          failure ??= { error };
          continue;
        }
      }
      stored = stored.filter((l) => !moving.includes(l));
      await io.updateCalendar(own.id, { exportLayers: stored });
    }
    return failure;
  });
}
