import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { Database as SQLite } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type Database from "@tauri-apps/plugin-sql";
import { LinkSimple } from "@phosphor-icons/react";

// Settings → Calendars over a seeded database: groups by source, the row's
// controls write through, and the Add calendar button waits for an item.

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  HTMLInputElement: dom.window.HTMLInputElement,
  // Radix's Switch looks for an enclosing form.
  HTMLFormElement: dom.window.HTMLFormElement ?? class {},
  Node: dom.window.Node,
  // Radix's Select keeps its closed content in a fragment.
  DocumentFragment: function () {
    return dom.window.document.createDocumentFragment();
  },
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

function migration(version: number): string {
  const rust = readFileSync(new URL("../../../src-tauri/src/db/migrations.rs", import.meta.url), "utf8");
  const start = rust.indexOf('r#"', rust.indexOf(`version: ${version},`)) + 3;
  return rust.slice(start, rust.indexOf('"#', start));
}
const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE local_events (id INTEGER PRIMARY KEY)");
sqlite.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
sqlite.exec(migration(78));
sqlite.exec(migration(79));

let createRoot: typeof import("react-dom/client").createRoot;
let CalendarsSection: typeof import("@/components/settings/calendars/CalendarsSection").CalendarsSection;
let AddCalendarMenu: typeof import("@/components/settings/calendars/AddCalendarMenu").AddCalendarMenu;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let syncStore: typeof import("@/stores/planning/calendarSyncStore").useCalendarSyncStore;
let initialSync: ReturnType<typeof import("@/stores/planning/calendarSyncStore").useCalendarSyncStore.getState>;
let restoreDb: () => void;
let root: Root;
let host: HTMLElement;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, MutationObserver: noopObserver });
  const connection = await import("@/lib/db/connection");
  const spy = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) => sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  restoreDb = () => spy.mockRestore();
  ({ createRoot } = await import("react-dom/client"));
  ({ CalendarsSection } = await import("@/components/settings/calendars/CalendarsSection"));
  ({ AddCalendarMenu } = await import("@/components/settings/calendars/AddCalendarMenu"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useCalendarSyncStore: syncStore } = await import("@/stores/planning/calendarSyncStore"));
  initialSync = syncStore.getState();
});

beforeEach(() => {
  syncStore.setState(initialSync, true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  host.remove();
});

afterAll(() => {
  restoreDb();
  sqlite.close();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

/** Render, then let the read and its re-render settle. */
async function mount(node: React.ReactNode) {
  await act(async () => {
    root.render(<TooltipProvider>{node}</TooltipProvider>);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const text = () => host.textContent ?? "";
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const click = (el: Element) => act(async () => {
  el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
});
const button = (label: string) =>
  [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const onPlatform = async (platform: string, run: () => Promise<void>) => {
  const set = (value: string) =>
    Object.defineProperty(globalThis, "navigator", { value: { platform: value, userAgent: "test" }, configurable: true, writable: true });
  set(platform);
  try {
    await run();
  } finally {
    set("MacIntel");
  }
};

describe("Sync automatically", () => {
  const row = () => host.querySelector("[data-calendar-sync-row]")!;

  test("says nothing under the label before the first sync", async () => {
    await mount(<CalendarsSection />);
    expect(row().textContent).toBe("Sync automaticallySync now");
  });

  test("says when the last sync finished", async () => {
    syncStore.setState({ lastSyncedAt: Date.now() - 2 * 60_000 });
    await mount(<CalendarsSection />);
    expect(row().textContent).toContain("Synced 2 min ago");
  });

  test("says Syncing… and holds Sync now while a sync runs", async () => {
    syncStore.setState({ syncing: true, lastSyncedAt: Date.now() - 2 * 60_000 });
    await mount(<CalendarsSection />);
    expect(row().textContent).toContain("Syncing…");
    expect(row().textContent).not.toContain("Synced");
    expect(button("Sync now")!.disabled).toBe(true);
  });

  test("Sync now runs a sync, which records when it finished", async () => {
    await onPlatform("Win32", async () => {
      await mount(<CalendarsSection />);
      await click(button("Sync now")!);
      await settle();
      expect(syncStore.getState().lastSyncedAt).not.toBeNull();
      expect(row().textContent).toContain("Synced just now");
    });
  });

  test("the switch turns automatic syncing off and saves it", async () => {
    await mount(<CalendarsSection />);
    const sw = host.querySelector('[aria-label="Sync automatically"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await click(sw);
    await settle();
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(syncStore.getState().autoSync).toBe(false);
    expect(sqlite.query("SELECT value FROM settings WHERE key = 'calendar.autoSync'").get()).toEqual({ value: "off" });
  });
});

describe("Settings → Calendars", () => {
  test("with nothing connected on macOS it says what the page is for and offers Add calendar", async () => {
    await mount(<CalendarsSection />);
    expect(text()).toContain("Nothing connected yet");
    expect(text()).toContain("Add calendar");
    expect(text()).not.toContain("Agent sees it");
  });

  test("on Windows neither the Mac Calendar menu item nor the Mac Calendar group renders", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { platform: "Win32", userAgent: "test" },
      configurable: true,
      writable: true,
    });
    sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, account, color, role, agent_visible) VALUES
      (99, 'mac', 'EK-win', 'Personal', 'iCloud', 'green', 'import', 0)`);
    try {
      await mount(<CalendarsSection />);
      expect(text()).toContain("Nothing connected yet");
      expect(text()).not.toContain("Mac Calendar");
      expect(text()).toContain("Add calendar"); // the link item; the Mac one is not offered
    } finally {
      sqlite.exec("DELETE FROM external_calendars WHERE id = 99");
      Object.defineProperty(globalThis, "navigator", {
        value: { platform: "MacIntel", userAgent: "test" },
        configurable: true,
        writable: true,
      });
    }
  });

  test("when Mac Calendar access is denied it shows the denied notice and Open Privacy settings", async () => {
    await mount(<CalendarsSection />);
    await act(async () => {
      window.dispatchEvent(new dom.window.CustomEvent("oculus:mac-calendar-status", { detail: "denied" }));
    });
    await settle();
    expect(text()).toContain("Mac Calendar");
    expect(text()).toContain("Oculus can't read your calendars");
    expect(text()).toContain("Open Privacy settings");
    expect(text()).toContain("Add calendar");
  });

  test("lists calendars under their source with direction, agent switch and synced time", async () => {
    sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, account, color, role, agent_visible, synced_at, last_error) VALUES
      (1, 'link', NULL, 'University timetable', NULL, 'indigo', 'import', 0, '2026-10-14 08:42:00', NULL),
      (2, 'mac', 'EK-1', 'Personal', 'iCloud', 'green', 'import', 0, NULL, NULL),
      (3, 'mac', 'EK-2', 'Work shifts', 'Google · sam@example.com', 'amber', 'off', 1, NULL, 'The calendar is gone')`);
    sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES ('ext_1_a', 1, 'Lecture', '2026-10-14T01:00:00Z')`);
    await mount(<CalendarsSection />);
    const t = text();
    expect(t.indexOf("Calendar link")).toBeLessThan(t.indexOf("Mac Calendar"));
    expect(t).toContain("1 event");
    expect(t).toContain("Import only");
    expect(t).toContain("iCloud");
    expect(t).toContain("The calendar is gone");
    expect(t).toContain("Not yet");
    expect(host.querySelector('[aria-label="Personal direction"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="University timetable direction"]')).toBeNull();
    expect(host.querySelector('[aria-label="The agent sees Work shifts"]')?.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[aria-label="Refresh Calendar link"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Refresh Mac Calendar"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Mac Calendar options"]')).not.toBeNull();
  });

  test("the agent switch writes through and tells the calendar views", async () => {
    let told = 0;
    const listen = () => told++;
    window.addEventListener("oculus:calendar-updated", listen);
    await mount(<CalendarsSection />);
    const sw = host.querySelector('[aria-label="The agent sees Personal"]')!;
    await act(async () => {
      sw.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    await settle();
    expect(sqlite.query("SELECT agent_visible FROM external_calendars WHERE id = 2").get()).toEqual({ agent_visible: 1 });
    expect(told).toBeGreaterThan(0);
    window.removeEventListener("oculus:calendar-updated", listen);
  });

  test("Disconnect in the Mac Calendar group menu removes Mac rows and events and keeps links", async () => {
    sqlite.exec(`INSERT INTO external_events (id, calendar_id, title, start_at) VALUES ('ext_2_a', 2, 'Dentist', '2026-10-15T01:00:00Z')`);
    await mount(<CalendarsSection />);
    const trigger = host.querySelector('[aria-label="Mac Calendar options"]')!;
    await act(async () => {
      trigger.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    await settle();
    expect(document.body.textContent).toContain("System Settings → Privacy & Security → Calendars");
    const disconnectBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Disconnect"),
    );
    expect(disconnectBtn).toBeDefined();
    await act(async () => {
      disconnectBtn!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    await settle();
    const remaining = sqlite.query("SELECT id, source FROM external_calendars ORDER BY id").all();
    expect(remaining).toEqual([{ id: 1, source: "link" }]);
    const macEvents = sqlite.query("SELECT id FROM external_events WHERE calendar_id = 2").all();
    expect(macEvents).toEqual([]);
  });
});

describe("Oculus's calendars in Settings", () => {
  const open = async (label: string) => {
    const trigger = host.querySelector(`[aria-label="${label}"]`)!;
    await act(async () => {
      trigger.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    await settle();
  };
  const layersIn = (name: string) =>
    [...document.body.querySelectorAll(`[aria-label="Layers in ${name}"] label`)].map((l) => l.textContent?.replace("Both ways", ""));

  test("with none yet, one row turns all three on", async () => {
    sqlite.exec("DELETE FROM external_calendars");
    sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, color, role) VALUES (2, 'mac', 'EK-1', 'Personal', 'green', 'import')`);
    await mount(<CalendarsSection />);
    expect([...host.querySelectorAll("[data-export-enable-row]")].map((r) => r.getAttribute("data-export-enable-row"))).toEqual(["all"]);
    expect(text()).toContain("Put Oculus in your calendar");
  });

  test("each calendar's ⋯ lists only its slot's layers, and a calendar turned off gets its own Turn on", async () => {
    sqlite.exec(`INSERT INTO external_calendars (id, source, external_id, name, color, role, export_layers, export_slot) VALUES
      (10, 'mac', 'EK-own', 'Oculus', 'indigo', 'export', '["note"]', 'own'),
      (11, 'mac', 'EK-deadlines', 'Oculus Deadlines', 'rose', 'export', '["due"]', 'deadlines')`);
    await mount(<CalendarsSection />);
    const t = text();
    expect(t.indexOf("Personal")).toBeLessThan(t.indexOf("Oculus Deadlines"));
    expect(t.indexOf("Oculus")).toBeLessThan(t.indexOf("Oculus Deadlines"));
    expect([...host.querySelectorAll("[data-export-enable-row]")].map((r) => r.getAttribute("data-export-enable-row"))).toEqual(["classes"]);
    expect(t).not.toContain("Put Oculus in your calendar");

    await open("Oculus options");
    expect(layersIn("Oculus")).toEqual(["Notes", "Tasks"]);
    const ticked = [...document.body.querySelectorAll('[aria-label="Layers in Oculus"] button[role="checkbox"]')].map((b) => b.getAttribute("aria-checked"));
    expect(ticked).toEqual(["true", "false"]);
    await open("Oculus options");
    await open("Oculus Deadlines options");
    expect(document.body.querySelector('[aria-label="Layers in Oculus Deadlines"]')).toBeNull();
    const actions = [...document.body.querySelectorAll("button")].map((b) => b.textContent);
    expect(actions).toContain("Turn off");
    expect(actions).toContain("Refresh now");
  });
});

describe("Add calendar", () => {
  test("is a button with a menu once a source offers an item", async () => {
    await mount(<AddCalendarMenu items={[{ id: "link", label: "Calendar link…", hint: "An .ics address", icon: LinkSimple }]} onError={() => {}} />);
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Add calendar"));
    expect(button).toBeDefined();
    expect(button!.getAttribute("aria-haspopup")).toBe("menu");
  });
});
