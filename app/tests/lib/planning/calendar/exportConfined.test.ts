import { describe, expect, test } from "bun:test";
import type { MacExportBatch, MacExportEvent } from "@/lib/planning/calendar/export/bridge";
import { toDesired } from "@/lib/planning/calendar/export/desired";
import { world } from "./exportWorld";

/** A personal event in `cal-personal`. */
function personal(itemId: string, over: Partial<MacExportEvent>): MacExportEvent {
  return {
    calendarIdentifier: "cal-personal", itemId, externalId: `uid-${itemId}`, title: "Dinner",
    startAt: "2026-10-18T08:00:00Z", endAt: "2026-10-18T09:00:00Z", allDay: false, location: null,
    description: null, url: null, lastModifiedAt: "2026-10-12T00:00:00Z", ...over,
  };
}

describe("a run whose reads also hand back other calendars' events", () => {
  test("adopts, pulls, updates and deletes only inside each row's own calendar", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const plan = w.addNote("Plan essay", "2026-10-19T01:00:00Z");
    const desiredPlan = toDesired((await w.io.loadCalendar()).find((e) => e.localId === plan)!);
    const tutorial = w.remoteOf("classes", "evt_1");
    // The student deleted the tutorial from Oculus Classes and added one of
    // their own there; Personal holds a copy sharing the tutorial's UID, an
    // event reading exactly as the new note, and one of their own.
    w.cal("classes").delete(tutorial.itemId);
    w.putEvent("cal-classes", { itemId: "study", title: "Study group", startAt: "2026-10-20T05:00:00Z", endAt: "2026-10-20T06:00:00Z", allDay: false, location: null, description: null, url: null });
    w.calendars.get("cal-personal")!.set("copy", personal("copy", { ...tutorial, calendarIdentifier: "cal-personal", itemId: "copy" }));
    w.calendars.get("cal-personal")!.set("twin", personal("twin", { ...desiredPlan, externalId: "uid-twin" }));
    w.calendars.get("cal-personal")!.set("dinner", personal("dinner", {}));
    const others = structuredClone(w.calendars.get("cal-personal")!);

    const read = w.io.read;
    w.io.read = async (id, known) => {
      const own = await read(id, known);
      const everyone = [...w.calendars.entries()].filter(([cal]) => cal !== id).flatMap(([, events]) => [...events.values()]);
      return { ...own, events: [...own.events, ...everyone] };
    };
    const batches: [string, MacExportBatch][] = [];
    const apply = w.io.apply;
    w.io.apply = async (id, batch) => {
      batches.push([id, structuredClone(batch)]);
      return apply(id, batch);
    };

    await w.run();
    expect(w.calendars.get("cal-personal")).toEqual(others);
    expect([...w.notes.values()].map((n) => n.title).sort()).toEqual(["Plan essay", "Revise"]);
    // Every update and delete targets an event in the calendar it was sent to.
    for (const [id, batch] of batches) {
      for (const target of [...batch.updates.map((u) => u.target), ...batch.deletes.map((d) => d.target)]) {
        expect(w.calendars.get(id)!.has(target.itemId)).toBe(true);
      }
    }
    // The tutorial was made again in Oculus Classes, beside the student's own.
    expect(w.titles("cal-classes")).toEqual(["MULT20015 · Tutorial", "Study group"]);
    expect(w.titles("cal-oculus")).toEqual(["Plan essay", "Revise"]);
    // Every mapping points into its own row's calendar.
    for (const slot of ["own", "classes", "deadlines"] as const) {
      for (const m of w.maps(slot).values()) expect(w.cal(slot).has(m.external_id.split("\t")[0])).toBe(true);
    }
    // Settled: the next run writes nothing.
    batches.length = 0;
    await w.run();
    expect(batches).toEqual([]);
  });
});
