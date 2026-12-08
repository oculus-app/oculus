import { describe, expect, test } from "bun:test";
import type { ExportSlot } from "@/lib/db";
import { exportTimes, toDesired } from "@/lib/planning/calendar/export/desired";
import { world, type World } from "./exportWorld";

/** An install from before the three calendars: one Oculus row with every
 *  layer it sent, its events already in Oculus. */
async function legacy(layers: string[]) {
  const w = world({ rows: [{ slot: "own", layers }] });
  const note = w.addNote("Revise", "2026-10-16T01:00:00Z");
  await seedLegacy(w, layers);
  return { w, note };
}

/** Puts each chosen layer's event in Oculus with its mapping, and the note's,
 *  as a run of the one-calendar export would have. */
async function seedLegacy(w: World, layers: string[]) {
  const own = w.row("own")!;
  const sent = [w.events.cls, w.events.due, w.events.lecture].filter((e) => layers.includes(e.kind));
  const noteEvents = (await w.io.loadCalendar()).filter((e) => e.kind === "note" && layers.includes("note"));
  for (const e of [...sent, ...noteEvents]) {
    const d = toDesired(e);
    const itemId = `old-${e.id}`;
    w.cal("own").set(itemId, {
      calendarIdentifier: own.external_id!, itemId, externalId: `uid-${itemId}`, title: d.title, startAt: d.startAt,
      endAt: d.endAt, allDay: d.allDay, location: d.location, description: d.description, url: d.url,
      lastModifiedAt: "2026-10-01T00:00:00Z",
    });
    w.maps("own").set(e.id, { calendar_id: own.id, oculus_id: e.id, external_id: `${itemId}\tuid-${itemId}`, fingerprint: d.fingerprint, remote_modified_at: "2026-10-01T00:00:00Z" });
  }
}

const slots = (w: World) => w.rows.map((r) => [r.export_slot, JSON.parse(r.export_layers!)]);

describe("splitting an install that exports to one calendar", () => {
  const cases: { name: string; layers: string[]; made: ExportSlot[]; rows: [string, string[]][] }[] = [
    {
      name: "the default four layers", layers: ["class", "due", "note", "task"], made: ["classes", "deadlines"],
      rows: [["own", ["note", "task"]], ["classes", ["class"]], ["deadlines", ["due"]]],
    },
    {
      name: "recordings on", layers: ["class", "due", "lecture", "note", "task"], made: ["classes", "deadlines"],
      rows: [["own", ["note", "task"]], ["classes", ["class", "lecture"]], ["deadlines", ["due"]]],
    },
    { name: "classes unticked", layers: ["due", "note", "task"], made: ["deadlines"], rows: [["own", ["note", "task"]], ["deadlines", ["due"]]] },
    { name: "deadlines unticked", layers: ["class", "note", "task"], made: ["classes"], rows: [["own", ["note", "task"]], ["classes", ["class"]]] },
    { name: "only notes", layers: ["note"], made: [], rows: [["own", ["note"]]] },
  ];
  for (const c of cases) {
    test(`${c.name}: makes only the calendars its layers need, moves the copies, and leaves every note alone`, async () => {
      const { w } = await legacy(c.layers);
      const before = w.noteState();
      await w.run();
      expect(w.log.filter((l) => l.startsWith("create")).map((l) => l.slice(7))).toEqual(c.made);
      expect(slots(w)).toEqual(c.rows);
      // The old copies left Oculus; each now lives only in its own calendar.
      const oculus = w.titles("cal-oculus");
      expect(oculus.filter((t) => t !== "Revise")).toEqual([]);
      expect(oculus.includes("Revise")).toBe(c.layers.includes("note"));
      if (c.made.includes("classes")) {
        const want = ["MULT20015 · Tutorial", ...(c.layers.includes("lecture") ? ["MULT20015 · Lecture 12"] : [])].sort();
        expect(w.titles("cal-new-classes")).toEqual(want);
      }
      if (c.made.includes("deadlines")) expect(w.titles("cal-new-deadlines")).toEqual(["MULT20015 · Problem set 4"]);
      expect([...w.maps("own").keys()].filter((k) => !k.startsWith("local_"))).toEqual([]);
      expect(w.noteState()).toEqual(before);
      // Settled: the next run writes nothing.
      w.log.length = 0;
      await w.run();
      expect(w.log.every((l) => l.startsWith("read"))).toBe(true);
    });
  }

  test("a calendar that can't be made leaves its layers going to Oculus, and the next run finishes the split", async () => {
    for (const failing of ["classes", "deadlines"] as const) {
      const { w } = await legacy(["class", "due", "note", "task"]);
      const before = w.noteState();
      w.failCreate.add(failing);
      await expect(w.run()).rejects.toThrow(`Couldn't create the`);
      const made = failing === "classes" ? "deadlines" : "classes";
      const kept = failing === "classes" ? "class" : "due";
      expect(slots(w)).toEqual([["own", [kept, "note", "task"]], [made, [made === "classes" ? "class" : "due"]]]);
      expect(w.row("own")!.last_error).toContain(`Couldn't create the`);
      expect(w.noteState()).toEqual(before);
      // The unsplit layer stays in Oculus, the other only in its new calendar.
      const kept_title = failing === "classes" ? "MULT20015 · Tutorial" : "MULT20015 · Problem set 4";
      const moved_title = failing === "classes" ? "MULT20015 · Problem set 4" : "MULT20015 · Tutorial";
      expect(w.titles("cal-oculus")).toEqual([kept_title, "Revise"].sort());
      expect(w.titles(`cal-new-${made}`)).toEqual([moved_title]);
      expect(w.maps("own").has(failing === "classes" ? "evt_1" : "asg_1")).toBe(true);

      w.failCreate.clear();
      await w.run();
      expect(slots(w).map((r) => r[0]).sort()).toEqual(["classes", "deadlines", "own"]);
      expect(JSON.parse(w.row("own")!.export_layers!)).toEqual(["note", "task"]);
      expect(w.titles("cal-oculus")).toEqual(["Revise"]);
      expect(w.titles(`cal-new-${failing}`)).toEqual([kept_title]);
      expect(w.row("own")!.last_error).toBeNull();
      expect(w.noteState()).toEqual(before);
    }
  });

  test("a quit between making the new row and cutting Oculus's layers never sends a layer twice", async () => {
    const { w } = await legacy(["class", "note", "task"]);
    const update = w.io.updateCalendar;
    w.io.updateCalendar = async (id, patch) => {
      if (patch.exportLayers) throw new Error("quit");
      return update(id, patch);
    };
    const before = w.noteState();
    await expect(w.run()).rejects.toThrow("quit");
    expect(slots(w)).toEqual([["own", ["class", "note", "task"]], ["classes", ["class"]]]);
    // Its row exists, so Oculus no longer sends classes even before the cut.
    expect(w.titles("cal-oculus")).toEqual(["Revise"]);
    expect(w.titles("cal-new-classes")).toEqual(["MULT20015 · Tutorial"]);
    w.io.updateCalendar = update;
    w.log.length = 0;
    await w.run();
    expect(w.log.filter((l) => l.startsWith("create"))).toEqual([]);
    expect(slots(w)).toEqual([["own", ["note", "task"]], ["classes", ["class"]]]);
    expect(w.titles("cal-oculus")).toEqual(["Revise"]);
    expect(w.titles("cal-new-classes")).toEqual(["MULT20015 · Tutorial"]);
    expect(w.noteState()).toEqual(before);
  });
});

describe("a split whose second layer cut fails", () => {
  test("sends each layer once meanwhile, and the next run finishes the cut without making anything", async () => {
    const { w } = await legacy(["class", "due", "note", "task"]);
    const update = w.io.updateCalendar;
    let cuts = 0;
    w.io.updateCalendar = async (id, patch) => {
      if (patch.exportLayers && ++cuts === 2) throw new Error("database is locked");
      return update(id, patch);
    };
    const before = w.noteState();
    await expect(w.run()).rejects.toThrow("database is locked");
    expect(slots(w)).toEqual([["own", ["due", "note", "task"]], ["classes", ["class"]], ["deadlines", ["due"]]]);
    expect(w.row("own")!.last_error).toContain("database is locked");
    // Its row exists, so Oculus no longer sends deadlines even before the cut.
    expect(w.titles("cal-oculus")).toEqual(["Revise"]);
    expect(w.titles("cal-new-classes")).toEqual(["MULT20015 · Tutorial"]);
    expect(w.titles("cal-new-deadlines")).toEqual(["MULT20015 · Problem set 4"]);

    w.io.updateCalendar = update;
    w.log.length = 0;
    await w.run();
    expect(w.log.filter((l) => l.startsWith("create"))).toEqual([]);
    expect(slots(w)).toEqual([["own", ["note", "task"]], ["classes", ["class"]], ["deadlines", ["due"]]]);
    expect(w.titles("cal-oculus")).toEqual(["Revise"]);
    expect(w.titles("cal-new-deadlines")).toEqual(["MULT20015 · Problem set 4"]);
    expect(w.row("own")!.last_error).toBeNull();
    expect(w.noteState()).toEqual(before);
  });
});

describe("a stray one-way copy in Oculus", () => {
  /** Unmapped copies of a class, a deadline and a recording sitting in Oculus. */
  const strays = (w: World) => {
    for (const e of [w.events.cls, w.events.due, w.events.lecture]) {
      const d = toDesired(e);
      w.putEvent("cal-oculus", { itemId: `stray-${e.id}`, title: d.title, startAt: d.startAt, endAt: d.endAt, allDay: d.allDay, location: d.location, description: d.description, url: d.url });
    }
  };

  const layouts: [string, { slot: ExportSlot; layers: string[] }[]][] = [
    ["with Classes and Deadlines on", [{ slot: "own", layers: ["note", "task"] }, { slot: "classes", layers: ["class"] }, { slot: "deadlines", layers: ["due"] }]],
    ["with them off", [{ slot: "own", layers: ["note", "task"] }]],
  ];
  for (const [name, rows] of layouts) {
    test(`is never pulled as a note, nor deleted, ${name}`, async () => {
      const w = world({ rows });
      strays(w);
      await w.run();
      expect(w.notes.size).toBe(0);
      expect(w.cal("own").size).toBe(3);
      await w.run();
      expect(w.notes.size).toBe(0);
    });
  }

  test("after a split loses its mappings, the old copies stay copies", async () => {
    const { w } = await legacy(["class", "due", "note", "task"]);
    w.maps("own").delete("evt_1");
    w.maps("own").delete("asg_1");
    await w.run();
    expect([...w.notes.values()].map((n) => n.title)).toEqual(["Revise"]);
  });

  test("a new event that reads differently still becomes a note", async () => {
    const w = world({ rows: [{ slot: "own", layers: ["note", "task"] }] });
    strays(w);
    const t = exportTimes(new Date("2026-10-18T09:00:00Z"), new Date("2026-10-18T10:00:00Z"), false);
    w.putEvent("cal-oculus", { itemId: "item-mine", title: "Shift", ...t, allDay: false, location: null, description: null, url: null });
    await w.run();
    expect([...w.notes.values()].map((n) => n.title)).toEqual(["Shift"]);
  });
});
