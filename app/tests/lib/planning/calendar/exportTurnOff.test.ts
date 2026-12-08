import { describe, expect, test } from "bun:test";
import { exportTimes } from "@/lib/planning/calendar/export/desired";
import { turnOffRow } from "@/lib/planning/calendar/export/turnOff";
import { NOW, world, type World } from "./exportWorld";

/** An event the student added in Calendar, which no run has read yet. */
function added(w: World, identifier: string, itemId: string, title: string) {
  const t = exportTimes(new Date("2026-10-18T09:00:00Z"), new Date("2026-10-18T10:00:00Z"), false);
  w.putEvent(identifier, { itemId, title, ...t, allDay: false, location: null, description: null, url: null });
}

const turnOff = (w: World, slot: "own" | "classes" | "deadlines") => turnOffRow(w.io, w.row(slot)!.id, NOW);

describe("turning a calendar off", () => {
  test("Oculus first pulls an event added in Calendar into a note, then leaves Calendar whole", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    added(w, "cal-oculus", "mine", "Shift");
    w.log.length = 0;
    expect(await turnOff(w, "own")).toBe("removed");
    expect([...w.notes.values()].map((n) => [n.title, n.source]).sort()).toEqual([["Revise", "manual"], ["Shift", "calendar"]]);
    expect(w.calendars.has("cal-oculus")).toBe(false);
    expect(w.row("own")).toBeUndefined();
    expect(w.mappings.has(1)).toBe(false);
    // The last sync made no calendar and pushed nothing.
    expect(w.log.filter((l) => /^(create |find|apply)/.test(l))).toEqual([]);
    expect(w.titles("cal-classes")).toEqual(["MULT20015 · Tutorial"]);
  });

  test("Oculus Classes keeps the student's own event and loses only Oculus's", async () => {
    const w = world();
    await w.run();
    added(w, "cal-classes", "mine", "Study group");
    expect(await turnOff(w, "classes")).toBe("kept");
    expect(w.titles("cal-classes")).toEqual(["Study group"]);
    expect(w.row("classes")).toBeUndefined();
    expect(w.notes.size).toBe(0);
    expect(w.titles("cal-deadlines")).toEqual(["MULT20015 · Problem set 4"]);
  });

  test("a pull that fails, or pauses, keeps the calendar with what it did not pull", async () => {
    const failing = world();
    await failing.run();
    added(failing, "cal-oculus", "mine", "Shift");
    failing.io.loadCalendar = async () => {
      throw new Error("database is locked");
    };
    expect(await turnOff(failing, "own")).toBe("kept");
    expect(failing.titles("cal-oculus")).toEqual(["Shift"]);
    expect(failing.row("own")).toBeUndefined();

    const paused = world();
    paused.addNote("A", "2026-10-16T01:00:00Z");
    paused.addNote("B", "2026-10-17T01:00:00Z");
    await paused.run();
    paused.cal("own").clear();
    added(paused, "cal-oculus", "mine", "Shift");
    expect(await turnOff(paused, "own")).toBe("kept");
    expect([...paused.notes.values()].map((n) => n.title)).toEqual(["A", "B"]);
    expect(paused.titles("cal-oculus")).toEqual(["Shift"]);
  });

  test("Oculus whose calendar is gone pulls nothing and makes nothing", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.calendars.delete("cal-oculus");
    w.found.own = "cal-classes";
    w.log.length = 0;
    expect(await turnOff(w, "own")).toBe("removed");
    expect(w.log.filter((l) => /^(create |find|apply)/.test(l))).toEqual([]);
    expect([...w.notes.values()].map((n) => n.title)).toEqual(["Revise"]);
  });

  test("uses the row's identifier as it is now, and does nothing for a row already gone", async () => {
    const w = world();
    await w.run();
    w.calendars.set("cal-moved", w.cal("classes"));
    w.calendars.delete("cal-classes");
    const classes = w.row("classes")!;
    classes.external_id = "cal-moved";
    w.log.length = 0;
    expect(await turnOffRow(w.io, classes.id, NOW)).toBe("removed");
    expect(w.log).toContain("remove cal-moved");
    w.log.length = 0;
    expect(await turnOffRow(w.io, classes.id, NOW)).toBe("removed");
    expect(w.log).toEqual([]);
  });

  test("without full access nothing in Calendar is touched", async () => {
    const w = world();
    await w.run();
    const status = w.io.status;
    w.io.status = async () => "denied";
    expect(await turnOff(w, "own")).toBe("unreachable");
    w.io.status = status;
    expect(w.row("own")).toBeUndefined();
    expect(w.log.filter((l) => l.startsWith("remove"))).toEqual([]);
  });

  test("a removal Calendar refuses is unreachable, with the row still gone", async () => {
    const w = world();
    await w.run();
    w.io.removeCalendar = async () => {
      throw new Error("Couldn't delete the calendar");
    };
    expect(await turnOff(w, "deadlines")).toBe("unreachable");
    expect(w.row("deadlines")).toBeUndefined();
  });
});
