import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { pane } from "@/stores/shell/tabs/panes";

// A rail button's right-click opens its page in a new tab, with no menu, and
// leaves the tab that was in front (a Search tab here) in the strip.

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
Object.defineProperty(globalThis, "document", {
  configurable: true, value: { addEventListener() {}, documentElement: { style: {} } },
});
Object.defineProperty(globalThis, "window", {
  configurable: true, value: { addEventListener() {}, setTimeout, clearTimeout },
});
const { openRailInNewTab } = await import("@/lib/shell/railClicks");
const { useTabStore } = await import("@/stores/shell/tabStore");
const { useSearchFocus } = await import("@/stores/shell/searchTabStore");
const originalState = useTabStore.getState();
afterAll(() => {
  useTabStore.setState(originalState);
  if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
  else Reflect.deleteProperty(globalThis, "window");
  if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
  else Reflect.deleteProperty(globalThis, "document");
});

const searchId = 500;

beforeEach(() => {
  useTabStore.setState({
    tabs: [{ ...pane(searchId, "/search/content"), focus: "main", side: null }],
    activeId: searchId,
    closed: [],
  });
});

const event = () => {
  let cancelled = false;
  return { preventDefault: () => (cancelled = true), cancelled: () => cancelled };
};

describe("right-click on a rail button", () => {
  test("cancels the native menu and opens the page in a new tab in front", () => {
    const e = event();
    openRailInNewTab(e, "/settings");
    expect(e.cancelled()).toBe(true);
    const { tabs, activeId } = useTabStore.getState();
    expect(tabs.map((t) => t.path)).toEqual(["/search/content", "/settings"]);
    expect(activeId).not.toBe(searchId);
    expect(tabs.find((t) => t.id === activeId)?.path).toBe("/settings");
  });

  test("leaves the Search tab's page untouched", () => {
    openRailInNewTab(event(), "/calendar");
    expect(useTabStore.getState().tabs.find((t) => t.id === searchId)?.path).toBe("/search/content");
  });

  test("on the glass icon opens another Search tab with its field focused", () => {
    const before = useSearchFocus.getState().seq;
    openRailInNewTab(event(), "/search");
    const { tabs } = useTabStore.getState();
    expect(tabs.filter((t) => t.path.startsWith("/search"))).toHaveLength(2);
    expect(useSearchFocus.getState().seq).toBe(before + 1);
  });
});
