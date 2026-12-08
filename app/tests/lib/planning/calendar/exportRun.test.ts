import { describe, expect, test } from "bun:test";
import { exportTimes } from "@/lib/planning/calendar/export/desired";
import { NOTES_PAUSED_MESSAGE } from "@/lib/planning/calendar/export/pull";
import { EXPORT_DENIED_MESSAGE, EXPORT_RECREATED_MESSAGE, runExport } from "@/lib/planning/calendar/export/run";
import { NOW, world, type World } from "./exportWorld";

const reads = ["read cal-classes", "read cal-deadlines", "read cal-oculus"];

describe("an export run", () => {
  test("each layer lands only in its own calendar, and nothing in the student's", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    expect(w.titles("cal-oculus")).toEqual(["Revise"]);
    expect(w.titles("cal-classes")).toEqual(["MULT20015 · Tutorial"]);
    expect(w.titles("cal-deadlines")).toEqual(["MULT20015 · Problem set 4"]);
    expect(w.calendars.get("cal-personal")!.size).toBe(0);
    expect(w.rows.map((r) => [r.export_slot, r.last_error])).toEqual([["own", null], ["classes", null], ["deadlines", null]]);
  });

  test("one-way calendars run first, and each row applies only to its own calendar with its own mappings", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    const seen: [string, string[]][] = [];
    const apply = w.io.apply;
    w.io.apply = async (id, batch) => {
      seen.push([id, [...batch.creates.map((c) => c.oculusId), ...batch.updates.map((u) => u.event.oculusId)]]);
      return apply(id, batch);
    };
    await w.run();
    expect(seen).toEqual([["cal-classes", ["evt_1"]], ["cal-deadlines", ["asg_1"]], ["cal-oculus", ["local_1"]]]);
    expect([...w.maps("classes").keys()]).toEqual(["evt_1"]);
    expect([...w.maps("deadlines").keys()]).toEqual(["asg_1"]);
    expect([...w.maps("own").keys()]).toEqual(["local_1"]);
  });

  test("a second run with nothing changed writes nothing", async () => {
    const w = world();
    w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(reads);
  });

  test("a note edited in Calendar comes back, and the round trip settles", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const r = w.remoteOf("own", `local_${id}`);
    const moved = exportTimes(new Date("2026-10-17T02:00:00Z"), null, false);
    w.cal("own").set(r.itemId, { ...r, title: "Revise ch. 4", ...moved, lastModifiedAt: "2026-10-12T00:00:00Z" });
    await w.run();
    expect(w.notes.get(id)).toMatchObject({ title: "Revise ch. 4", start_at: "2026-10-17T02:00:00Z", end_at: null });
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(reads);
  });

  test("an event added in Oculus becomes a note, and isn't pushed back as a copy", async () => {
    const w = world();
    await w.run();
    const t = exportTimes(new Date("2026-10-18T09:00:00Z"), new Date("2026-10-18T10:00:00Z"), false);
    w.putEvent("cal-oculus", { itemId: "item-mine", title: "Shift", ...t, allDay: false, location: null, description: null, url: null });
    await w.run();
    expect([...w.notes.values()].map((n) => [n.title, n.source])).toEqual([["Shift", "calendar"]]);
    expect(w.cal("own").size).toBe(1);
  });

  test("an event added in a one-way calendar is never pulled", async () => {
    const w = world();
    await w.run();
    const t = exportTimes(new Date("2026-10-18T09:00:00Z"), new Date("2026-10-18T10:00:00Z"), false);
    for (const cal of ["cal-classes", "cal-deadlines"]) {
      w.putEvent(cal, { itemId: `item-${cal}`, title: "Shift", ...t, allDay: false, location: null, description: null, url: null });
    }
    await w.run();
    expect(w.notes.size).toBe(0);
    expect(w.cal("classes").size).toBe(2);
    expect(w.cal("deadlines").size).toBe(2);
  });

  test("an edit made in Oculus during the run outlives the Calendar edit it pulled", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const r = w.remoteOf("own", `local_${id}`);
    w.cal("own").set(r.itemId, { ...r, title: "Calendar's", lastModifiedAt: "2026-10-12T00:00:00Z" });
    const read = w.io.localEvents;
    w.io.localEvents = async () => {
      const seen = await read();
      if (w.log.at(-1) === "read cal-oculus") w.editNote(id, "Oculus's");
      return seen.map((n) => ({ ...n }));
    };
    await w.run();
    expect(w.notes.get(id)!.title).toBe("Oculus's");
    expect(w.remoteOf("own", `local_${id}`).title).toBe("Oculus's");
  });

  test("a note edited in Oculus while Calendar deleted it is kept and sent again", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.cal("own").delete(w.remoteOf("own", `local_${id}`).itemId);
    const read = w.io.localEvents;
    w.io.localEvents = async () => {
      const seen = await read();
      if (w.log.at(-1) === "read cal-oculus") w.editNote(id, "Revise ch. 5");
      return seen.map((n) => ({ ...n }));
    };
    await w.run();
    expect(w.notes.get(id)!.title).toBe("Revise ch. 5");
    expect(w.remoteOf("own", `local_${id}`).title).toBe("Revise ch. 5");
  });

  test("a note deleted in Calendar is deleted in Oculus", async () => {
    const w = world();
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    w.cal("own").delete(w.remoteOf("own", `local_${id}`).itemId);
    await w.run();
    expect(w.notes.has(id)).toBe(false);
    expect(w.maps("own").has(`local_${id}`)).toBe(false);
  });

  test("a class edited in Calendar is overwritten", async () => {
    const w = world();
    await w.run();
    const r = w.remoteOf("classes", "evt_1");
    w.cal("classes").set(r.itemId, { ...r, title: "Skip this" });
    await w.run();
    expect(w.remoteOf("classes", "evt_1").title).toBe("MULT20015 · Tutorial");
  });

  test("with notes not exported, nothing is pulled", async () => {
    const w = world({ rows: [{ slot: "own", layers: ["task"] }] });
    w.putEvent("cal-oculus", {
      itemId: "item-mine", title: "Shift", startAt: "2026-10-18T09:00:00Z", endAt: "2026-10-18T10:00:00Z",
      allDay: false, location: null, description: null, url: null,
    });
    await w.run();
    expect(w.notes.size).toBe(0);
  });
});

describe("a quit between the Calendar save and the mappings", () => {
  /** Fails the run's first mapping write after an apply once, as a quit there would. */
  const quitAfterSave = (w: World) => {
    const write = w.io.writeMappings;
    w.io.writeMappings = async (id, rows, deletes) => {
      if (w.log.at(-1)?.startsWith("apply") && rows.every((r) => r.external_id !== "")) {
        w.io.writeMappings = write;
        throw new Error("quit");
      }
      return write(id, rows, deletes);
    };
  };

  test("a note that left the window keeps living after its event was deleted", async () => {
    const w = world({ rows: [{ slot: "own", layers: ["note", "task"] }] });
    const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
    await w.run();
    const later = NOW + 60 * 86_400_000;
    quitAfterSave(w);
    await expect(runExport(w.io, later)).rejects.toThrow("quit");
    expect(w.maps("own").has(`local_${id}`)).toBe(true);
    await runExport(w.io, later);
    expect(w.notes.has(id)).toBe(true);
    expect(w.maps("own").has(`local_${id}`)).toBe(false);
  });

  test("a class saved without its mapping, then changed, is updated, not duplicated", async () => {
    const w = world({ rows: [{ slot: "classes", layers: ["class"] }] });
    quitAfterSave(w);
    await expect(w.run()).rejects.toThrow("quit");
    expect(w.maps("classes").get("evt_1")?.external_id).toBe("");
    w.events.cls.title = "Tutorial (moved room)";
    await w.run();
    expect(w.titles("cal-classes")).toEqual(["MULT20015 · Tutorial (moved room)"]);
  });

  test("a failed Calendar write takes its planned mappings back", async () => {
    const w = world();
    w.io.apply = async () => {
      throw new Error("Couldn't save to Calendar");
    };
    await expect(w.run()).rejects.toThrow("Couldn't save to Calendar");
    expect([...w.mappings.values()].every((m) => m.size === 0)).toBe(true);
  });
});

describe("run guards", () => {
  test("without full access nothing is read, written or deleted, and every row says so", async () => {
    for (const status of ["denied", "writeOnly", "notDetermined", "restricted"] as const) {
      const w = world({ status });
      const id = w.addNote("Revise", "2026-10-16T01:00:00Z");
      w.maps("own").set(`local_${id}`, { calendar_id: 1, oculus_id: `local_${id}`, external_id: "item-gone", fingerprint: "x", remote_modified_at: null });
      await w.run();
      expect(w.log).toEqual([]);
      expect(w.notes.has(id)).toBe(true);
      expect(w.rows.map((r) => r.last_error)).toEqual([EXPORT_DENIED_MESSAGE, EXPORT_DENIED_MESSAGE, EXPORT_DENIED_MESSAGE]);
    }
  });

  test("a deleted Oculus calendar is made again and everything pushed, with no note deleted", async () => {
    const w = world();
    const a = w.addNote("A", "2026-10-16T01:00:00Z");
    const b = w.addNote("B", "2026-10-17T01:00:00Z");
    await w.run();
    w.calendars.delete("cal-oculus");
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-classes", "read cal-deadlines", "read cal-oculus", "find own", "create own", "apply cal-new-own"]);
    expect(w.row("own")!.external_id).toBe("cal-new-own");
    expect([...w.notes.keys()]).toEqual([a, b]);
    expect(w.titles("cal-new-own")).toEqual(["A", "B"]);
    expect(w.maps("own").size).toBe(2);
    expect(w.maps("classes").size).toBe(1);
    expect(w.row("own")!.last_error).toBe(EXPORT_RECREATED_MESSAGE);
    expect(w.row("classes")!.last_error).toBeNull();
    await w.run();
    expect(w.row("own")!.last_error).toBeNull();
  });

  test("a deleted Oculus Classes is made again with its own title, and only its mappings are cleared", async () => {
    const w = world();
    w.addNote("A", "2026-10-16T01:00:00Z");
    await w.run();
    w.calendars.delete("cal-classes");
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(["read cal-classes", "find classes", "create classes", "apply cal-new-classes", "read cal-deadlines", "read cal-oculus"]);
    expect(w.titles("cal-new-classes")).toEqual(["MULT20015 · Tutorial"]);
    expect(w.maps("own").size).toBe(1);
    expect(w.maps("deadlines").size).toBe(1);
  });

  test("a calendar under a new identifier is adopted, not made twice", async () => {
    const w = world();
    const a = w.addNote("A", "2026-10-16T01:00:00Z");
    await w.run();
    const moved = new Map([...w.cal("own")].map(([k, e]) => [k, { ...e, calendarIdentifier: "cal-moved" }]));
    w.calendars.delete("cal-oculus");
    w.calendars.set("cal-moved", moved);
    w.found.own = "cal-moved";
    w.rows.push({ ...w.row("own")!, id: 9, role: "off", export_slot: null, external_id: "cal-moved" });
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual([...reads, "find own", "deleteCalendar 9", "read cal-moved"]);
    expect(w.row("own")!.external_id).toBe("cal-moved");
    expect(w.titles("cal-moved")).toEqual(["A"]);
    expect([...w.notes.keys()]).toEqual([a]);
    expect(w.row("own")!.last_error).toBeNull();
  });

  test("a calendar another export row holds is never adopted", async () => {
    const w = world();
    await w.run();
    w.calendars.delete("cal-oculus");
    w.found.own = "cal-classes";
    await w.run();
    expect(w.row("own")!.external_id).toBe("cal-new-own");
    expect(w.row("classes")!.external_id).toBe("cal-classes");
  });

  test("a run that finds its row turned off meanwhile doesn't make the calendar again", async () => {
    const w = world();
    await w.run();
    w.calendars.delete("cal-oculus");
    const list = w.io.listCalendars;
    let listed = 0;
    w.io.listCalendars = async () => {
      const rows = await list();
      return listed++ === 0 ? rows : rows.filter((r) => r.export_slot !== "own");
    };
    w.log.length = 0;
    await w.run();
    expect(w.log).toEqual(reads);
    expect(w.calendars.has("cal-new-own")).toBe(false);
  });

  test("many notes vanishing pauses Oculus alone, counted from its mappings, and the next run that finds them clears it", async () => {
    const w = world();
    const ids = [w.addNote("A", "2026-10-16T01:00:00Z"), w.addNote("B", "2026-10-17T01:00:00Z"), w.addNote("C", "2026-10-18T01:00:00Z")];
    await w.run();
    const hidden = ids.slice(0, 2).map((id) => w.remoteOf("own", `local_${id}`));
    for (const r of hidden) w.cal("own").delete(r.itemId);
    await w.run();
    expect(w.row("own")!.last_error).toBe(NOTES_PAUSED_MESSAGE);
    expect(w.row("classes")!.last_error).toBeNull();
    expect([...w.notes.keys()]).toEqual(ids);
    expect(w.cal("own").size).toBe(1);
    for (const r of hidden) w.cal("own").set(r.itemId, r);
    await w.run();
    expect(w.row("own")!.last_error).toBeNull();
    expect([...w.notes.keys()]).toEqual(ids);
  });

  test("a one-way calendar losing its events never pauses notes", async () => {
    const w = world({ rows: [{ slot: "own", layers: ["note", "task"] }, { slot: "classes", layers: ["class", "lecture"] }] });
    const id = w.addNote("A", "2026-10-16T01:00:00Z");
    await w.run();
    w.cal("classes").clear();
    await w.run();
    expect(w.row("own")!.last_error).toBeNull();
    expect(w.notes.has(id)).toBe(true);
    expect(w.titles("cal-classes")).toEqual(["MULT20015 · Lecture 12", "MULT20015 · Tutorial"]);
  });

  test("one row failing records its error there, the others still sync, and the error is raised", async () => {
    const w = world();
    w.addNote("A", "2026-10-16T01:00:00Z");
    const apply = w.io.apply;
    w.io.apply = async (id, batch) => {
      if (id === "cal-classes") throw new Error("Couldn't save to Calendar");
      return apply(id, batch);
    };
    await expect(w.run()).rejects.toThrow("Couldn't save to Calendar");
    expect(w.row("classes")!.last_error).toContain("Couldn't save to Calendar");
    expect(w.maps("classes").size).toBe(0);
    expect(w.row("deadlines")!.last_error).toBeNull();
    expect(w.row("own")!.last_error).toBeNull();
    expect(w.titles("cal-deadlines")).toEqual(["MULT20015 · Problem set 4"]);
    expect(w.titles("cal-oculus")).toEqual(["A"]);
  });
});
