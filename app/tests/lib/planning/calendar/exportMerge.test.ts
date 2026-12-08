import { describe, expect, test } from "bun:test";
import type { DbCalendarExport, DbLocalEvent } from "@/lib/db";
import { fromLocalRow, NO_SUBJECT, type CalEvent } from "@/lib/planning/calendar";
import { encodeRemoteIds, decodeRemoteIds, type MacExportEvent } from "@/lib/planning/calendar/export/bridge";
import {
  desiredEvents,
  exportTimes,
  exportTitle,
  oneWayFingerprints,
  parseExportLayers,
  remoteFingerprint,
  stripExportTitle,
  toDesired,
  type DesiredEvent,
} from "@/lib/planning/calendar/export/desired";
import { adoptByFingerprint } from "@/lib/planning/calendar/export/match";
import { planPull } from "@/lib/planning/calendar/export/pull";
import { planPush } from "@/lib/planning/calendar/export/push";
import { EXPORT_SLOTS, SLOT_LAYERS, slotOfLayer } from "@/lib/planning/calendar/export/slots";

const CAL = "cal-oculus";
const NOW = Date.parse("2026-10-14T00:00:00Z");

function note(id: number, over: Partial<DbLocalEvent> = {}): DbLocalEvent {
  return {
    id,
    subject_id: null,
    subject_code: null,
    kind: "note",
    title: `Note ${id}`,
    start_at: `2026-10-${10 + id}T01:00:00Z`,
    end_at: null,
    all_day: 0,
    notes: null,
    source: "manual",
    created_at: "2026-10-01 00:00:00",
    updated_at: "2026-10-01 00:00:00",
    ...over,
  };
}

/** The Calendar event Oculus would have written for a note. */
function pushed(row: DbLocalEvent, over: Partial<MacExportEvent> = {}): MacExportEvent {
  const d = toDesired(fromLocalRow(row)!);
  return {
    calendarIdentifier: CAL,
    itemId: `item-${row.id}`,
    externalId: `uid-${row.id}`,
    title: d.title,
    startAt: d.startAt,
    endAt: d.endAt,
    allDay: d.allDay,
    location: null,
    description: d.description,
    url: null,
    lastModifiedAt: "2026-10-01T00:00:00Z",
    ...over,
  };
}

function mapped(row: DbLocalEvent, remote = pushed(row)): DbCalendarExport {
  return {
    calendar_id: 1,
    oculus_id: `local_${row.id}`,
    external_id: encodeRemoteIds(remote),
    fingerprint: toDesired(fromLocalRow(row)!).fingerprint,
    remote_modified_at: remote.lastModifiedAt,
  };
}

/** A pull with every note going out, unless `desired` says what does; the
 *  one-way set is `oneWay`'s events, none by default. */
function pull(rows: DbLocalEvent[], mappings: DbCalendarExport[], remote: MacExportEvent[], desired?: DesiredEvent[], oneWay: CalEvent[] = []) {
  const plan = planPull({
    calendarId: 1,
    calendarIdentifier: CAL,
    mappings,
    remote,
    localEvents: rows,
    desired: desired ?? rows.map((r) => toDesired(fromLocalRow(r)!)),
    oneWay: oneWayFingerprints(oneWay, NOW),
  });
  for (const d of plan.deletes) expect(d.seen.id).toBe(d.localId);
  return { ...plan, deletes: plan.deletes.map(({ localId, oculusId }) => ({ localId, oculusId })) };
}

function cls(over: Partial<CalEvent> = {}): CalEvent {
  return {
    id: "evt_1",
    kind: "class",
    subjectId: 7,
    subjectCode: "MULT20015",
    title: "Tutorial",
    start: new Date("2026-10-15T03:15:00Z"),
    end: new Date("2026-10-15T04:15:00Z"),
    allDay: false,
    location: "Room 1",
    url: "https://canvas.example/1",
    description: null,
    lectureId: null,
    localId: null,
    localSource: null,
    taskId: null,
    projectId: null,
    projectName: null,
    calendarId: null,
    calendarName: null,
    calendarColor: null,
    ...over,
  };
}

describe("what goes out", () => {
  test("each layer belongs to exactly one calendar", () => {
    const all = EXPORT_SLOTS.flatMap((slot) => SLOT_LAYERS[slot]);
    expect([...all].sort()).toEqual(["class", "due", "lecture", "note", "task"]);
    expect(all.map(slotOfLayer)).toEqual(["classes", "classes", "deadlines", "own", "own"]);
  });

  test("a row reads only its slot's layers; recordings start off and unreadable layers fall back", () => {
    expect(parseExportLayers(null, "own")).toEqual(["note", "task"]);
    expect(parseExportLayers(null, "classes")).toEqual(["class"]);
    expect(parseExportLayers("nope", "deadlines")).toEqual(["due"]);
    const legacy = '["class","due","note","external","lecture"]';
    expect(parseExportLayers(legacy, "own")).toEqual(["note"]);
    expect(parseExportLayers(legacy, "classes")).toEqual(["class", "lecture"]);
    expect(parseExportLayers(legacy, "deadlines")).toEqual(["due"]);
  });

  test("only chosen layers in the window, never an imported event", () => {
    const events = [
      cls(),
      cls({ id: "evt_old", start: new Date(NOW - 40 * 86_400_000), end: new Date(NOW - 40 * 86_400_000 + 3_600_000) }),
      cls({ id: "evt_far", start: new Date(NOW + 401 * 86_400_000), end: null }),
      cls({ id: "lecture_1", kind: "lecture" }),
      cls({ id: "ext_1_x", kind: "external" }),
    ];
    expect(desiredEvents(events, ["class", "lecture"], NOW).map((d) => d.oculusId)).toEqual(["evt_1", "lecture_1"]);
    expect(desiredEvents(events, ["class"], NOW).map((d) => d.oculusId)).toEqual(["evt_1"]);
  });

  test("subject events lead with the code; personal ones keep their title", () => {
    expect(exportTitle(cls())).toBe("MULT20015 · Tutorial");
    expect(exportTitle(cls({ title: "MULT20015 Tutorial" }))).toBe("MULT20015 Tutorial");
    expect(exportTitle(cls({ subjectId: NO_SUBJECT, subjectCode: "Personal" }))).toBe("Tutorial");
    expect(stripExportTitle("MULT20015 · Revise", "MULT20015")).toBe("Revise");
    expect(stripExportTitle("Revise", "MULT20015")).toBe("Revise");
  });

  test("an instant lasts 15 minutes; an all-day event ends at the next midnight", () => {
    const at = new Date("2026-10-15T03:00:00Z");
    expect(exportTimes(at, null, false)).toEqual({ startAt: "2026-10-15T03:00:00Z", endAt: "2026-10-15T03:15:00Z" });
    const day = new Date(2026, 9, 15, 0, 0);
    const { endAt } = exportTimes(day, null, true);
    expect(new Date(endAt).getTime()).toBe(new Date(2026, 9, 16).getTime());
  });

  test("a note's fingerprint ignores a location or URL added in Calendar", () => {
    const row = note(1);
    const r = pushed(row);
    expect(remoteFingerprint({ ...r, location: "Library", url: "https://x" }, true)).toBe(remoteFingerprint(r, true));
    expect(remoteFingerprint({ ...r, location: "Library" }, false)).not.toBe(remoteFingerprint(r, false));
  });

  test("stored identifiers round-trip", () => {
    expect(decodeRemoteIds(encodeRemoteIds({ itemId: "a", externalId: "b" }))).toEqual({ itemId: "a", externalId: "b" });
    expect(decodeRemoteIds(encodeRemoteIds({ itemId: "a", externalId: null }))).toEqual({ itemId: "a", externalId: "a" });
  });
});

describe("pull", () => {
  test("unchanged on both sides does nothing", () => {
    const row = note(1);
    const plan = pull([row], [mapped(row)], [pushed(row)]);
    expect(plan).toEqual({ paused: false, updates: [], deletes: [], creates: [], refreshes: [] });
  });

  test("changed only in Calendar: the note takes the edit, without the code it was given", () => {
    const row = note(1, { subject_id: 7, subject_code: "MAST20004_2026_SM2" });
    const r = pushed(row, { title: "MAST20004 · Moved", startAt: "2026-10-20T05:00:00Z", endAt: "2026-10-20T05:15:00Z", description: "bring calculator", lastModifiedAt: "2026-10-05T00:00:00Z" });
    const plan = pull([row], [mapped(row)], [r]);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].input).toMatchObject({ subjectId: 7, kind: "note", title: "Moved", startAt: "2026-10-20T05:00:00Z", endAt: null, notes: "bring calculator" });
    expect(plan.updates[0].mapping.fingerprint).toBe(remoteFingerprint(r, true));
  });

  test("changed only in Oculus: the pull leaves it for the push", () => {
    const before = note(1);
    const after = note(1, { title: "Edited here", updated_at: "2026-10-05 00:00:00" });
    expect(pull([after], [mapped(before)], [pushed(before)]).updates).toEqual([]);
  });

  test("changed on both sides: the later edit wins", () => {
    const before = note(1);
    const remote = pushed(before, { title: "Calendar's", lastModifiedAt: "2026-10-06T00:00:00Z" });
    const olderHere = note(1, { title: "Oculus's", updated_at: "2026-10-05 00:00:00" });
    const newerHere = note(1, { title: "Oculus's", updated_at: "2026-10-07 00:00:00" });
    expect(pull([olderHere], [mapped(before)], [remote]).updates[0].input.title).toBe("Calendar's");
    expect(pull([newerHere], [mapped(before)], [remote]).updates).toEqual([]);
  });

  test("changed on both sides at the same second: Oculus wins the tie", () => {
    const before = note(1);
    const remote = pushed(before, { title: "Calendar's", lastModifiedAt: "2026-10-06T00:00:00Z" });
    const tied = note(1, { title: "Oculus's", updated_at: "2026-10-06 00:00:00" });
    expect(pull([tied], [mapped(before)], [remote]).updates).toEqual([]);
  });

  test("changed on both sides with no Calendar time: Oculus wins", () => {
    const before = note(1);
    const remote = pushed(before, { title: "Calendar's", lastModifiedAt: null });
    const here = note(1, { title: "Oculus's", updated_at: null });
    expect(pull([here], [mapped(before)], [remote]).updates).toEqual([]);
  });

  test("gone from Calendar: the note and its mapping go", () => {
    const rows = [note(1), note(2), note(3)];
    const plan = pull(rows, rows.map((r) => mapped(r)), [pushed(rows[0]), pushed(rows[1])]);
    expect(plan.deletes).toEqual([{ localId: 3, oculusId: "local_3" }]);
    expect(plan.paused).toBe(false);
  });

  test("a lone mapped note deleted in Calendar is deleted, not a pause", () => {
    const row = note(1);
    expect(pull([row], [mapped(row)], []).deletes).toEqual([{ localId: 1, oculusId: "local_1" }]);
  });

  test("an unmapped event in the Oculus calendar becomes a note", () => {
    const r: MacExportEvent = { ...pushed(note(9)), itemId: "item-new", externalId: "uid-new", title: "Dentist", description: "  " };
    const plan = pull([], [], [r]);
    expect(plan.creates).toHaveLength(1);
    expect(plan.creates[0].input).toMatchObject({ subjectId: null, kind: "note", source: "calendar", title: "Dentist", notes: null, endAt: null });
    expect(plan.creates[0].mapping.external_id).toBe("item-new\tuid-new");
  });

  test("a CalDAV sync that changed the item id finds the note by its UID", () => {
    const row = note(1);
    const plan = pull([row], [mapped(row)], [pushed(row, { itemId: "item-rotated" })]);
    expect(plan.deletes).toEqual([]);
    expect(plan.creates).toEqual([]);
    expect(plan.refreshes[0].external_id).toBe("item-rotated\tuid-1");
  });

  test("a mapped class is never read back as a note", () => {
    const m: DbCalendarExport = { calendar_id: 1, oculus_id: "evt_1", external_id: "item-c\tuid-c", fingerprint: "x", remote_modified_at: null };
    const r: MacExportEvent = { ...pushed(note(1)), itemId: "item-c", externalId: "uid-c", title: "MULT20015 · Tutorial" };
    const plan = pull([], [m], [r]);
    expect(plan.creates).toEqual([]);
    expect(plan.updates).toEqual([]);
  });
});

describe("guards", () => {
  test("more than half the mapped notes missing at once: no deletes, no new notes, paused", () => {
    const rows = [note(1), note(2), note(3)];
    const stranger: MacExportEvent = { ...pushed(note(8)), itemId: "item-x", externalId: "uid-x" };
    const plan = pull(rows, rows.map((r) => mapped(r)), [pushed(rows[0]), stranger]);
    expect(plan.paused).toBe(true);
    expect(plan.deletes).toEqual([]);
    expect(plan.creates).toEqual([]);
  });

  test("while paused, an edit made in Calendar still comes back", () => {
    const rows = [note(1), note(2), note(3)];
    const edited = pushed(rows[0], { title: "Edited there", lastModifiedAt: "2026-10-05T00:00:00Z" });
    const plan = pull(rows, rows.map((r) => mapped(r)), [edited]);
    expect(plan.paused).toBe(true);
    expect(plan.updates.map((u) => u.input.title)).toEqual(["Edited there"]);
  });

  test("exactly half missing is not a pause", () => {
    const rows = [note(1), note(2), note(3), note(4)];
    const plan = pull(rows, rows.map((r) => mapped(r)), [pushed(rows[0]), pushed(rows[1])]);
    expect(plan.paused).toBe(false);
    expect(plan.deletes.map((d) => d.localId)).toEqual([3, 4]);
  });

  test("a pull never deletes a note that has no mapping", () => {
    const unmapped = [note(1), note(2, { source: "agent" })];
    const plan = pull(unmapped, [], []);
    expect(plan.deletes).toEqual([]);
    const mappedRow = note(3);
    expect(pull([...unmapped, mappedRow], [mapped(mappedRow)], []).deletes).toEqual([{ localId: 3, oculusId: "local_3" }]);
  });

  test("a mapped note that left the export set is not deleted when its event is gone", () => {
    const rows = [note(1), note(2)];
    const plan = pull(rows, rows.map((r) => mapped(r)), [pushed(rows[0])], [toDesired(fromLocalRow(rows[0])!)]);
    expect(plan.deletes).toEqual([]);
    expect(plan.paused).toBe(false);
  });

  test("a note whose event was only planned, never saved, is not gone", () => {
    const row = note(1);
    const planned = { ...mapped(row), external_id: "" };
    const plan = pull([row], [planned], []);
    expect(plan.deletes).toEqual([]);
    expect(plan.paused).toBe(false);
  });

  test("an unmapped event that reads exactly as any one-way event is not made a note, whatever this calendar sends", () => {
    const d = toDesired(cls());
    const copy: MacExportEvent = {
      calendarIdentifier: CAL, itemId: "item-copy", externalId: "uid-copy", title: d.title, startAt: d.startAt,
      endAt: d.endAt, allDay: false, location: d.location, description: d.description, url: d.url, lastModifiedAt: null,
    };
    expect(pull([], [], [copy], [], [cls()]).creates).toEqual([]);
    expect(pull([], [], [copy], [], [cls({ kind: "lecture" })]).creates).toEqual([]);
    expect(pull([], [], [copy], [], []).creates).toHaveLength(1);
  });

  test("events in another calendar are never read, matched or made into notes", () => {
    const row = note(1);
    const elsewhere = pushed(row, { calendarIdentifier: "cal-personal" });
    const stranger: MacExportEvent = { ...pushed(note(5)), calendarIdentifier: "cal-personal", itemId: "item-p" };
    const plan = pull([row], [mapped(row)], [elsewhere, stranger]);
    expect(plan.creates).toEqual([]);
    expect(plan.updates).toEqual([]);
    expect(plan.deletes).toEqual([{ localId: 1, oculusId: "local_1" }]);
  });
});

describe("push", () => {
  const d = toDesired(cls());
  const remote: MacExportEvent = {
    calendarIdentifier: CAL,
    itemId: "item-c",
    externalId: "uid-c",
    title: d.title,
    startAt: d.startAt,
    endAt: d.endAt,
    allDay: false,
    location: d.location,
    description: null,
    url: d.url,
    lastModifiedAt: "2026-10-01T00:00:00Z",
  };
  const m: DbCalendarExport = { calendar_id: 1, oculus_id: "evt_1", external_id: "item-c\tuid-c", fingerprint: d.fingerprint, remote_modified_at: remote.lastModifiedAt };
  const push = (desired = [d], mappings = [m], events = [remote], notesPaused = false) =>
    planPush({ calendarId: 1, calendarIdentifier: CAL, desired, mappings, remote: events, notesPaused });

  test("unmapped events are created; unchanged ones are left alone", () => {
    expect(push([d], [], []).batch.creates.map((c) => c.oculusId)).toEqual(["evt_1"]);
    expect(push().batch).toEqual({ creates: [], updates: [], deletes: [] });
  });

  test("a change in Oculus is written again", () => {
    const moved = toDesired(cls({ location: "Room 2" }));
    expect(push([moved]).batch.updates).toEqual([{ target: { itemId: "item-c", externalId: "uid-c" }, event: expect.objectContaining({ location: "Room 2" }) }]);
  });

  test("an edit made in Calendar to a one-way event is overwritten", () => {
    const edited = { ...remote, title: "My tutorial" };
    expect(push([d], [m], [edited]).batch.updates[0].event.title).toBe("MULT20015 · Tutorial");
  });

  test("an event that left the set is deleted, and its mapping dropped", () => {
    const plan = push([], [m], [remote]);
    expect(plan.batch.deletes).toEqual([{ oculusId: "evt_1", target: { itemId: "item-c", externalId: "uid-c" } }]);
    expect(plan.dropped).toEqual(["evt_1"]);
  });

  test("a one-way event deleted in Calendar comes back", () => {
    expect(push([d], [m], []).batch.creates.map((c) => c.oculusId)).toEqual(["evt_1"]);
  });

  test("while paused, a missing mapped note is not created again", () => {
    const row = note(1);
    const nd = toDesired(fromLocalRow(row)!);
    expect(push([nd], [mapped(row)], [], true).batch.creates).toEqual([]);
    expect(push([nd], [mapped(row)], [], false).batch.creates.map((c) => c.oculusId)).toEqual(["local_1"]);
  });

  test("a note keeps the location and URL the student added in Calendar", () => {
    const row = note(1, { title: "Edited" });
    const nd = toDesired(fromLocalRow(row)!);
    const plan = push([nd], [mapped(note(1))], [pushed(note(1), { location: "Library" })]);
    expect(plan.batch.updates[0].event.preserveRemoteExtras).toBe(true);
    expect(push([d], [], []).batch.creates[0].preserveRemoteExtras).toBe(false);
  });

  test("never targets an event in another calendar", () => {
    const elsewhere = { ...remote, calendarIdentifier: "cal-personal" };
    const updated = push([toDesired(cls({ location: "Room 2" }))], [m], [elsewhere]).batch;
    expect(updated.updates).toEqual([]);
    expect(updated.creates.map((c) => c.oculusId)).toEqual(["evt_1"]);
    expect(push([], [m], [elsewhere]).batch.deletes).toEqual([]);
  });
});

describe("adopting by fingerprint", () => {
  test("a saved event whose mapping was never written is adopted, not made a note", () => {
    const d = toDesired(cls());
    const r: MacExportEvent = { calendarIdentifier: CAL, itemId: "item-c", externalId: "uid-c", title: d.title, startAt: d.startAt, endAt: d.endAt, allDay: false, location: d.location, description: null, url: d.url, lastModifiedAt: null };
    const adopted = adoptByFingerprint({ calendarId: 1, mappings: [], owned: [r], desired: [d], isTwoWay: () => false });
    expect(adopted.map((a) => [a.oculus_id, a.external_id])).toEqual([["evt_1", "item-c\tuid-c"]]);
    expect(pull([], adopted, [r]).creates).toEqual([]);
  });

  test("a note whose identifiers both changed is found by what it says", () => {
    const row = note(1);
    const r = pushed(row, { itemId: "item-new", externalId: "uid-new" });
    const adopted = adoptByFingerprint({ calendarId: 1, mappings: [mapped(row)], owned: [r], desired: [], isTwoWay: () => true });
    expect(adopted.map((a) => a.external_id)).toEqual(["item-new\tuid-new"]);
    const plan = pull([row], adopted, [r]);
    expect(plan.deletes).toEqual([]);
    expect(plan.creates).toEqual([]);
  });
});
