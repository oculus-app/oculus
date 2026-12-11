import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { parseHTML } from "linkedom";
import { act, type ReactElement } from "react";
import type { Root } from "react-dom/client";
import type Database from "@tauri-apps/plugin-sql";
import type { ActivityDay, UsageDay } from "@/lib/activity/usage";
import type { RecentItem } from "@/lib/activity/home";
import type { Subject } from "@/lib/db";
import { displayLocale } from "@/lib/format/locale";

// Home opens everything in this tab: Pick up's items, and the day view under
// the heatmap. The data layers are stubbed with spies (a module mock would
// last the whole run); the database answers every read with no rows.

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// Event listeners go through Tauri's internals; nothing ever fires here.
const tauri = { transformCallback: () => 0, invoke: async () => null, unregisterCallback: () => {} };
const store = new Map<string, string>();
const localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
};
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let MemoryRouter: typeof import("react-router-dom").MemoryRouter;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let root: Root;
let host: HTMLDivElement;
const restores: (() => void)[] = [];
let navigateActive: Mock<(path: string, state?: unknown) => void>;
let openBeside: Mock<(path: string, state?: unknown) => void>;
let openKnown: Mock<(...args: unknown[]) => void>;
let loadRecent: Mock<(limit: number) => Promise<RecentItem[]>>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    ResizeObserver: noopObserver,
    __TAURI_INTERNALS__: tauri,
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    localStorage,
  });
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });

  const connection = await import("@/lib/db/connection");
  const db = spyOn(connection, "getDb").mockResolvedValue({
    select: async () => [],
    execute: async () => ({ rowsAffected: 0 }),
  } as unknown as Database);
  const core = await import("@tauri-apps/api/core");
  const invoke = spyOn(core, "invoke").mockResolvedValue(null as never);
  const routers = await import("@/lib/shell/tabRouters");
  navigateActive = spyOn(routers, "navigateActive").mockImplementation(() => {});
  openBeside = spyOn(routers, "openBeside").mockImplementation(() => {});
  const files = await import("@/lib/files/openFile");
  openKnown = spyOn(files, "openKnown").mockImplementation(() => {}) as never;
  const home = await import("@/lib/activity/home");
  loadRecent = spyOn(home, "loadRecent").mockResolvedValue([]);
  restores.push(...[db, invoke, navigateActive, openBeside, openKnown, loadRecent].map((s) => () => s.mockRestore()));

  ({ createRoot } = await import("react-dom/client"));
  ({ MemoryRouter } = await import("react-router-dom"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  navigateActive.mockClear();
  openBeside.mockClear();
  openKnown.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

afterAll(async () => {
  for (const r of restores) r();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function mount(el: ReactElement) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <TooltipProvider>{el}</TooltipProvider>
      </MemoryRouter>,
    );
  });
  // Let the effects' reads land.
  await act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const text = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll("button")] as HTMLButtonElement[];
const button = (label: string) => {
  const want = label.toLowerCase();
  const b = buttons().find((x) => x.getAttribute("aria-label") === label || x.textContent?.toLowerCase().includes(want));
  expect(b).toBeDefined();
  return b!;
};
const click = (el: Element) => act(async () => void el.dispatchEvent(new dom.window.Event("click", { bubbles: true })));

const at = (h: number, m = 0, d = 10) => new Date(2026, 11, d, h, m).getTime();
const subjects = new Map<number, Subject>([[1, { id: 1, code: "COMP30027_2026_SM2" } as Subject]]);
const file = (id: number, filename: string) =>
  ({ id, subject_id: 1, filename, relative_path: `Course/${filename}`, subject_code: "COMP30027_2026_SM2" }) as never;

/** A day with time and one of each kind of entry. */
const busy: ActivityDay = {
  hours: Array.from({ length: 24 }, (_, h) => (h === 9 ? 900 : h === 12 ? 1800 : 0)),
  active: 2700,
  types: [
    { group: "lectures", seconds: 1800 },
    { group: "files", seconds: 900 },
  ],
  subjects: [
    { subjectId: 1, seconds: 2400 },
    { subjectId: 0, seconds: 300 },
  ],
  entries: [
    { kind: "lecture", at: at(12, 50), lecture: { id: "L21", subject_id: 1, title: "Lecture 21: Neural networks", subject_code: "COMP30027_2026_SM2" } },
    { kind: "chat", at: at(10, 35), thread: { id: 7, title: "Backprop by hand", subject_id: 1 }, messages: 4 },
    { kind: "file", at: at(9, 20), file: file(10, "tutorial.pdf"), edited: false },
    { kind: "review", at: at(9, 5), subjectId: 1, cards: 12, practice: false },
  ],
};
/** A date as the day view heads it, in the locale the tests run in. */
const long = (d: number) =>
  new Date(2026, 11, d).toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "long" });
const none: ActivityDay = { hours: new Array(24).fill(0), active: 0, types: [], subjects: [], entries: [] };

describe("DayActivityView", () => {
  async function view(day: string, isToday: boolean, activity: ActivityDay | null, onStep = (_: number) => {}) {
    const { DayActivityView } = await import("@/components/home/rhythm/DayActivity");
    await mount(
      <DayActivityView
        day={day}
        isToday={isToday}
        activity={activity}
        canPrev
        canNext={!isToday}
        onStep={onStep}
        subjects={subjects}
      />,
    );
  }

  test("today: its time so far, when, by type and subject, and each entry opening in this tab", async () => {
    await view("2026-12-10", true, busy);
    expect(text()).toContain("Today");
    expect(text()).toContain("45m active so far · 9 am – 1 pm");
    expect(text()).toContain("Lectures30m");
    expect(text()).toContain("No subject");
    expect(text()).toContain("Lecture 21: Neural networks");
    expect(text()).toContain("Chat · 4 messages that day");
    expect(text()).toContain("Reviewed 12 cards");
    expect(text()).toContain("Lectures and files are listed on the last day you opened them.");
    expect(button("Day after").disabled).toBe(true);

    await click(button("Lecture 21: Neural networks"));
    expect(navigateActive).toHaveBeenCalledWith(expect.stringContaining("/subjects/1/lecture?id=L21"));
    await click(button("tutorial"));
    expect(openKnown).toHaveBeenCalledWith("Course/tutorial.pdf", expect.anything(), { here: true });
    expect(openBeside).not.toHaveBeenCalled();
    const review = button("Reviewed 12 cards");
    expect(review.getAttribute("data-tab-href")).toBe("/revision/review?subject=1&topic=all");
  });

  test("a past day: its date, no 'so far', and time the list can't account for", async () => {
    const past: ActivityDay = { ...busy, entries: busy.entries.filter((e) => e.kind === "chat") };
    await view("2026-12-08", false, past);
    expect(text()).toContain(long(8));
    expect(text()).not.toContain("so far");
    expect(text()).toContain("45m active · 9 am – 1 pm");
    expect(text()).toContain("You spent 30m in lectures and 15m in files this day.");
    expect(button("Day after").disabled).toBe(false);
  });

  test("an empty day says so, today and before", async () => {
    await view("2026-12-05", false, none);
    expect(text()).toContain(`No study recorded on ${long(5)}.`);
    expect(text()).not.toContain("What you studied");
    await view("2026-12-10", true, none);
    expect(text()).toContain("Nothing yet today. What you open shows up here as you go.");
  });

  test("‹ and › step a day", async () => {
    const steps: number[] = [];
    await view("2026-12-08", false, busy, (n) => steps.push(n));
    await click(button("Day before"));
    await click(button("Day after"));
    expect(steps).toEqual([-1, 1]);
  });
});

describe("Heatmap", () => {
  test("arrow keys move the picked day a day or a week, never past today or the first week", async () => {
    const { Heatmap } = await import("@/components/home/rhythm/Heatmap");
    const { weekColumns } = await import("@/lib/activity/usage");
    const today = new Date(2026, 11, 10);
    const weeks = weekColumns(today, 12);
    const days = new Map<string, UsageDay>([["2026-12-09", { open: 3600, active: 3600 }]]);
    const picks: string[] = [];
    let selected = "2026-12-10";
    const render = () =>
      mount(
        <Heatmap
          weeks={weeks}
          days={days}
          today="2026-12-10"
          selected={selected}
          onSelect={(k) => {
            picks.push(k);
            selected = k;
          }}
        />,
      );
    await render();
    const cell = (key: string) => host.querySelector(`[data-day="${key}"]`) as HTMLButtonElement;
    expect(cell("2026-12-10").getAttribute("aria-pressed")).toBe("true");
    expect(cell("2026-12-10").getAttribute("tabindex")).toBe("0");
    expect(cell("2026-12-09").getAttribute("tabindex")).toBe("-1");

    const key = async (k: string) => {
      const e = new dom.window.Event("keydown", { bubbles: true });
      Object.assign(e, { key: k });
      await act(async () => void cell(selected).dispatchEvent(e));
      await render();
    };
    await key("ArrowDown"); // tomorrow: not yet
    await key("ArrowRight"); // next week: not yet
    await key("ArrowUp");
    await key("ArrowLeft");
    expect(picks).toEqual(["2026-12-09", "2026-12-02"]);
    expect(cell("2026-12-02").getAttribute("aria-pressed")).toBe("true");

    await click(cell("2026-11-20"));
    expect(picks.at(-1)).toBe("2026-11-20");
    // The first column is the Monday eleven weeks before this one.
    selected = weeks[0][0]!.key;
    await render();
    await key("ArrowLeft");
    expect(picks.at(-1)).toBe("2026-11-20");
  });
});

describe("ContinueCard", () => {
  const lecture = {
    id: "L21",
    subject_id: 1,
    subject_code: "COMP30027_2026_SM2",
    title: "Lecture 21: Neural networks",
    date: "2026-12-10",
    duration_seconds: 3600,
    progress_seconds: 1500,
    completed: 0,
    content_end_status: "none",
    video_path: null,
    video2_path: null,
  } as never;

  test("opens the lecture and the earlier items in this tab, with no Ask button", async () => {
    loadRecent.mockResolvedValue([
      { kind: "lecture", at: "2026-12-10 03:00:00", lecture },
      { kind: "file", at: "2026-12-10 02:00:00", file: file(10, "tutorial.pdf") },
    ]);
    const { ContinueCard } = await import("@/components/home/ContinueCard");
    await mount(<ContinueCard />);

    expect(text()).toContain("Lecture 21: Neural networks");
    expect(text()).not.toContain("Ask about this");
    const resume = button("Resume");
    expect(resume.getAttribute("data-tab-href")).toContain("/subjects/1/lecture?id=L21");
    await click(resume);
    expect(navigateActive).toHaveBeenCalledWith(expect.stringContaining("/subjects/1/lecture?id=L21"));

    await click(button("tutorial"));
    expect(openKnown).toHaveBeenCalledWith("Course/tutorial.pdf", expect.anything(), { here: true });
    expect(openBeside).not.toHaveBeenCalled();
    loadRecent.mockResolvedValue([]);
  });
});

describe("HomePage", () => {
  test("has no Ready to review, and the study rhythm spans the page", async () => {
    const { default: HomePage } = await import("@/pages/start/HomePage");
    await mount(<HomePage />);
    expect(text()).toContain("Your study rhythm");
    expect(text()).toContain("Pick up where you left off");
    expect(text()).not.toContain("Ready to review");
    expect(text()).not.toContain("Start review");
    const rhythm = [...host.querySelectorAll("section")].find((s) => s.textContent?.includes("Your study rhythm"));
    expect(rhythm?.className).toContain("@min-[820px]/home:col-span-2");
  });
});
