import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { DbFile } from "@/lib/db";
import type { CalEvent } from "@/lib/planning/calendar";

// An event card opens its links beside the page (Calendar) or, with
// `opens="here"`, in this tab and web pages as a new tab (Home). ⌘-click is a
// new tab either way.

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let MemoryRouter: typeof import("react-router-dom").MemoryRouter;
let EventCard: typeof import("@/components/calendar/EventCard").EventCard;
let openLinkOut: Mock<(link: unknown, newTab: boolean) => Promise<void>>;
let openKnown: Mock<(...args: unknown[]) => void>;
let findAssignmentFile: Mock<(e: CalEvent) => Promise<DbFile | null>>;
const restores: (() => void)[] = [];

beforeAll(async () => {
  Object.assign(globalThis, globals);
  const links = await import("@/lib/files/canvasLinks");
  openLinkOut = spyOn(links, "openLinkOut").mockResolvedValue();
  const files = await import("@/lib/files/openFile");
  openKnown = spyOn(files, "openKnown").mockImplementation(() => {}) as never;
  const assignment = await import("@/lib/planning/calendar/assignmentFile");
  findAssignmentFile = spyOn(assignment, "findAssignmentFile").mockResolvedValue(null);
  restores.push(...[openLinkOut, openKnown, findAssignmentFile].map((s) => () => s.mockRestore()));
  ({ createRoot } = await import("react-dom/client"));
  ({ MemoryRouter } = await import("react-router-dom"));
  ({ EventCard } = await import("@/components/calendar/EventCard"));
});

beforeEach(() => {
  openLinkOut.mockClear();
  openKnown.mockClear();
  findAssignmentFile.mockResolvedValue(null);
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

const event = (over: Partial<CalEvent>): CalEvent => ({
  id: "e",
  title: "Assignment 2",
  kind: "due",
  subjectId: 1,
  subjectCode: "COMP30027",
  start: new Date(2026, 11, 10, 23, 59),
  end: null,
  allDay: false,
  location: null,
  url: "https://canvas.example/courses/1/assignments/2",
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
});

/** Renders the card and clicks the action labelled `label`. */
async function press(e: CalEvent, label: string, opens?: "here", metaKey = false) {
  const host = document.body.appendChild(document.createElement("div"));
  let root: Root;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <MemoryRouter>
        <EventCard event={e} opens={opens} onClose={() => {}} />
      </MemoryRouter>,
    );
  });
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent?.includes(label));
  expect(b).toBeDefined();
  const click = new dom.window.Event("click", { bubbles: true });
  Object.assign(click, { metaKey });
  await act(async () => {
    b!.dispatchEvent(click);
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => root.unmount());
  host.remove();
}

const synced = { id: 5, subject_id: 1, relative_path: "Course/Assignments/Assignment 2.md" } as DbFile;

describe("EventCard without opens (Calendar)", () => {
  test("Open assignment opens the synced page beside the page", async () => {
    findAssignmentFile.mockResolvedValue(synced);
    await press(event({}), "Open assignment");
    expect(openKnown).toHaveBeenCalledWith(synced.relative_path, synced, { newTab: false, here: false });
  });

  test("Open assignment with no synced page, and Open in Canvas, open the web page beside", async () => {
    await press(event({}), "Open assignment");
    await press(event({ kind: "class" }), "Open in Canvas");
    expect(openLinkOut.mock.calls.map((c) => c[1])).toEqual([false, false]);
  });

  test("⌘-click opens a new tab", async () => {
    await press(event({ kind: "class" }), "Open in Canvas", undefined, true);
    expect(openLinkOut).toHaveBeenCalledWith(expect.any(String), true);
  });
});

/** The `data-web-links` mark `AppLayout`'s link handler reads, over a
 *  description link. */
async function linkMark(opens?: "here"): Promise<string | null> {
  const host = document.body.appendChild(document.createElement("div"));
  let root: Root;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <MemoryRouter>
        <EventCard event={event({ description: "[Apply](https://example.edu/apply)" })} opens={opens} onClose={() => {}} />
      </MemoryRouter>,
    );
  });
  const link = host.querySelector('a[href="https://example.edu/apply"]');
  expect(link).not.toBeNull();
  const mark = link!.closest("[data-web-links]")?.getAttribute("data-web-links") ?? null;
  await act(async () => root.unmount());
  host.remove();
  return mark;
}

describe('EventCard opens="here" (Home)', () => {
  test("a description's web link is marked to open as a new tab, on Home only", async () => {
    expect(await linkMark("here")).toBe("new-tab");
    expect(await linkMark()).toBeNull();
  });

  test("Open assignment opens the synced page in this tab", async () => {
    findAssignmentFile.mockResolvedValue(synced);
    await press(event({}), "Open assignment", "here");
    expect(openKnown).toHaveBeenCalledWith(synced.relative_path, synced, { newTab: false, here: true });
  });

  test("web links open as a new tab: no synced page, Open in Canvas and Open link", async () => {
    await press(event({}), "Open assignment", "here");
    await press(event({ kind: "class" }), "Open in Canvas", "here");
    await press(event({ kind: "external", calendarName: "Personal" }), "Open link", "here");
    expect(openLinkOut.mock.calls.map((c) => c[1])).toEqual([true, true, true]);
  });
});
