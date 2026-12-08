import { decodeRemoteIds } from "./bridge";
import { finalSync, type ExportIo } from "./run";
import { cutFromOwn } from "./split";

/** What turning a calendar off did: `removed`, it left Calendar; `kept`,
 *  Oculus's own events left it and it stays because it holds events Oculus
 *  did not write; `unreachable`, no full access or the removal failed, so it
 *  is all still in Calendar. */
export type ExportTurnOff = "removed" | "kept" | "unreachable";

/**
 * Turns one export row off under `exclusive`, re-reading it by id (a row
 * already gone was turned off by an earlier call, which reported). Oculus
 * first pulls one last time (`finalSync`), so an event added in Calendar
 * becomes a note; a failed or paused pull only means more stays in Calendar.
 * Then the row and its mappings go, before Calendar is touched, so no run
 * can bring the calendar back, and Calendar removes the calendar only if
 * every event in it is one of the row's mapped ones.
 */
export function turnOffRow(io: ExportIo, calendarId: number, nowMs = Date.now()): Promise<ExportTurnOff> {
  return io.exclusive(async () => {
    const row = (await io.listCalendars()).find((c) => c.id === calendarId && c.role === "export");
    if (!row) return "removed";
    const full = (await io.status()) === "full";
    if (full && row.export_slot === "own") {
      try {
        await finalSync(io, row, nowMs);
      } catch (err) {
        console.error(`the last pull from ${row.name} failed`, err);
      }
    }
    const known = (await io.listMappings(row.id))
      .map((m) => decodeRemoteIds(m.external_id))
      .filter((k) => k.itemId || k.externalId);
    await io.deleteCalendar(row.id);
    if (row.export_slot) await cutFromOwn(io, row.export_slot);
    io.changed();
    if (!full || !row.external_id) return "unreachable";
    try {
      return (await io.removeCalendar(row.external_id, known)) === "kept" ? "kept" : "removed";
    } catch (err) {
      console.error(`turning ${row.name} off in Calendar failed`, err);
      return "unreachable";
    }
  });
}
