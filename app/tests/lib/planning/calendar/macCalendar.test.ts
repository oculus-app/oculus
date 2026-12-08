import { describe, expect, test } from "bun:test";
import type { DbExternalCalendar } from "@/lib/db";
import {
  isMacImportConnected,
  nearestTagColor,
  planMacCalendarSync,
  toExternalEvents,
  type MacCalendarEvent,
  type MacCalendarInfo,
} from "@/lib/planning/calendar";

function makeRow(overrides: Partial<DbExternalCalendar>): DbExternalCalendar {
  return {
    id: 1,
    source: "mac",
    external_id: "EK-1",
    name: "Personal",
    account: "iCloud",
    color: "green",
    role: "off",
    agent_visible: 0,
    export_layers: null,
    export_slot: null,
    synced_at: null,
    last_error: null,
    created_at: "2026-10-14 00:00:00",
    event_count: 0,
    ...overrides,
  };
}

function makeRemote(overrides: Partial<MacCalendarInfo>): MacCalendarInfo {
  return {
    identifier: "EK-1",
    title: "Personal",
    sourceTitle: "iCloud",
    sourceType: "caldav",
    account: "iCloud",
    color: "#3f9b6e",
    allowsContentModifications: true,
    ...overrides,
  };
}

describe("nearestTagColor", () => {
  test("maps each exact tag palette hex back to itself", () => {
    expect(nearestTagColor("#7b8494")).toBe("slate");
    expect(nearestTagColor("#5e6ad2")).toBe("indigo");
    expect(nearestTagColor("#3f9b6e")).toBe("green");
    expect(nearestTagColor("#c98a1c")).toBe("amber");
    expect(nearestTagColor("#d0586f")).toBe("rose");
    expect(nearestTagColor("#8f63c9")).toBe("purple");
    expect(nearestTagColor("#2f9a9a")).toBe("teal");
    expect(nearestTagColor("#d9712f")).toBe("orange");
  });

  test("maps vivid macOS Calendar hues to their nearest tag palette colour", () => {
    expect(nearestTagColor("#ff2968")).toBe("rose");
    expect(nearestTagColor("#ff6a00")).toBe("orange");
    expect(nearestTagColor("#ffcc00")).toBe("amber");
    expect(nearestTagColor("#63da38")).toBe("green");
    expect(nearestTagColor("#00b8b8")).toBe("teal");
    expect(nearestTagColor("#1badf8")).toBe("teal");
    expect(nearestTagColor("#3b82f6")).toBe("indigo");
    expect(nearestTagColor("#cc73e1")).toBe("purple");
  });

  test("maps neutral greys and missing or invalid hexes to slate", () => {
    expect(nearestTagColor("#8e8e93")).toBe("slate");
    expect(nearestTagColor("#000000")).toBe("slate");
    expect(nearestTagColor("#ffffff")).toBe("slate");
    expect(nearestTagColor(null)).toBe("slate");
    expect(nearestTagColor(undefined)).toBe("slate");
    expect(nearestTagColor("not-a-color")).toBe("slate");
  });
});

describe("planMacCalendarSync", () => {
  test("adds new calendars as off, removes vanished ones, and imports only import rows", () => {
    const existing: DbExternalCalendar[] = [
      makeRow({ id: 1, source: "link", external_id: null, name: "Timetable", role: "import" }),
      makeRow({ id: 2, external_id: "EK-keep-import", name: "Work shifts", role: "import" }),
      makeRow({ id: 3, external_id: "EK-keep-off", name: "Birthdays", role: "off" }),
      makeRow({ id: 4, external_id: "EK-vanished", name: "Old Club", role: "import" }),
    ];
    const remote: MacCalendarInfo[] = [
      makeRemote({ identifier: "EK-keep-import", title: "Work shifts", color: "#ffcc00" }),
      makeRemote({ identifier: "EK-keep-off", title: "Birthdays", color: "#8e8e93" }),
      makeRemote({
        identifier: "EK-new",
        title: "Family",
        account: "Google · sam@gmail.com",
        color: "#63da38",
      }),
    ];

    const plan = planMacCalendarSync(existing, remote);
    expect(plan.toAdd).toEqual([
      {
        source: "mac",
        externalId: "EK-new",
        name: "Family",
        account: "Google · sam@gmail.com",
        color: "green",
        role: "off",
        agentVisible: false,
      },
    ]);
    expect(plan.toRemove.map((c) => c.id)).toEqual([4]);
    expect(plan.toImport.map((c) => c.id)).toEqual([2]);
  });

  test("never offers or removes any of Oculus's three calendars", () => {
    const existing: DbExternalCalendar[] = [
      makeRow({ id: 10, external_id: "EK-oculus", name: "Oculus", role: "export", export_slot: "own" }),
      makeRow({ id: 12, external_id: "EK-classes", name: "Oculus Classes", role: "export", export_slot: "classes" }),
      makeRow({ id: 13, external_id: "EK-deadlines", name: "Oculus Deadlines", role: "export", export_slot: "deadlines" }),
      makeRow({ id: 11, external_id: "EK-personal", name: "Personal", role: "import" }),
    ];
    const remote: MacCalendarInfo[] = [
      makeRemote({ identifier: "EK-oculus", title: "Oculus", color: "#5e6ad2" }),
      makeRemote({ identifier: "EK-classes", title: "Oculus Classes", color: "#2f9a9a" }),
      makeRemote({ identifier: "EK-deadlines", title: "Oculus Deadlines", color: "#d0586f" }),
      makeRemote({ identifier: "EK-personal", title: "Personal", color: "#3f9b6e" }),
    ];

    const plan = planMacCalendarSync(existing, remote);
    expect(plan.toAdd).toEqual([]);
    expect(plan.toRemove).toEqual([]);
    expect(plan.toImport.map((c) => c.id)).toEqual([11]);

    // Even if they disappeared from Calendar, the import leaves them to the export.
    const planWhenExportGone = planMacCalendarSync(existing, [remote[3]]);
    expect(planWhenExportGone.toRemove).toEqual([]);
  });

  test("Oculus's calendars alone are not a connection for import", () => {
    const three = (["own", "classes", "deadlines"] as const).map((slot, i) =>
      makeRow({ id: 30 + i, external_id: `EK-${slot}`, role: "export", export_slot: slot }),
    );
    expect(isMacImportConnected(three)).toBe(false);
    expect(isMacImportConnected([...three, makeRow({ id: 40, role: "off" })])).toBe(true);
  });

  test("an empty list removes nothing", () => {
    const existing: DbExternalCalendar[] = [
      makeRow({ id: 20, external_id: "EK-a", name: "Personal", role: "import" }),
      makeRow({ id: 21, external_id: "EK-b", name: "Work", role: "off" }),
    ];
    const plan = planMacCalendarSync(existing, []);
    expect(plan.toRemove).toEqual([]);
    expect(plan.toImport).toEqual([]);
  });
});

describe("toExternalEvents", () => {
  test("prefixes every occurrence id with ext_<calendarId>_", () => {
    const raw: MacCalendarEvent[] = [
      {
        calendarIdentifier: "EK-1",
        occurrenceKey: "abcdef0123456789abcdef01",
        title: "Shift",
        startAt: "2026-10-14T07:00:00Z",
        endAt: "2026-10-14T11:30:00Z",
        allDay: false,
        location: "Cafe",
        description: null,
        url: null,
      },
    ];
    expect(toExternalEvents(5, raw)).toEqual([
      {
        id: "ext_5_abcdef0123456789abcdef01",
        title: "Shift",
        start_at: "2026-10-14T07:00:00Z",
        end_at: "2026-10-14T11:30:00Z",
        all_day: false,
        location: "Cafe",
        description: null,
        url: null,
      },
    ]);
  });
});
