import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { DbTaskWithProject } from "@/lib/planning/projects";
import type { TasksDisplay } from "@/components/projects/display/settings";
import { isMac } from "@/lib/platform";
import { NO_PROJECTS, tag, task } from "./fixtures";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const globals = {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  HTMLInputElement: dom.window.HTMLInputElement,
  Node: dom.window.Node,
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

// Space and ⌘-Enter reach the shell through this module; the test watches the calls.
const beside: [number, string][] = [];
const newTabs: string[] = [];
mock.module("@/components/projects/lists/openTask", () => ({
  toggleBeside: (tabId: number, href: string) => (beside.push([tabId, href]), true),
  openInNewTab: (href: string) => void newTabs.push(href),
}));

let createRoot: typeof import("react-dom/client").createRoot;
let React: typeof import("react");
let Router: typeof import("react-router-dom");
let TasksTable: typeof import("@/components/projects/lists/TasksTable").TasksTable;
let TaskRow: typeof import("@/components/projects/lists/TaskRow").TaskRow;
let DEFAULT_DISPLAY: TasksDisplay;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let root: Root;
let host: HTMLDivElement;
let quiet: ReturnType<typeof spyOn>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  React = await import("react");
  Router = await import("react-router-dom");
  ({ TasksTable } = await import("@/components/projects/lists/TasksTable"));
  ({ TaskRow } = await import("@/components/projects/lists/TaskRow"));
  ({ DEFAULT_DISPLAY } = await import("@/components/projects/display/settings"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
});
beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  beside.length = 0;
  newTabs.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  quiet.mockRestore();
});
afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const fire = (target: EventTarget, type: string, init: Record<string, unknown> = {}) =>
  act(async () => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    target.dispatchEvent(Object.assign(event, init));
  });
const list = () => host.querySelector<HTMLElement>(".task-table")!;
const press = async (key: string, init: Record<string, unknown> = {}) => {
  await fire(list(), "keydown", { key, ...init });
  await settle();
};
const focusedKey = () => host.querySelector<HTMLElement>('[data-list-key][class*="inset_2px"]')?.dataset.listKey ?? null;
const field = () => document.querySelector<HTMLInputElement>('[role="combobox"]');

let where = "";
function Where() {
  where = Router.useLocation().pathname;
  return null;
}

const parent = task({ id: 900, title: "Parent", column_id: "doing" });
const child = task({ id: 901, parent_id: 900, title: "Child", column_id: "todo" });
const other = task({ id: 902, title: "Other", column_id: "todo", project_id: null });

async function mount(tasks: DbTaskWithProject[], display: Partial<TasksDisplay> = {}, onAdd?: () => void, onMenu?: (menu: string) => void) {
  const actions = { onMove: () => {}, onTags: () => {}, onDue: () => {}, onRefile: () => {}, onCreateTag: async (name: string) => tag(1, name) };
  await act(async () => root.render(
    <TooltipProvider>
      <Router.MemoryRouter initialEntries={["/tasks"]}>
        <Where />
        <TasksTable tasks={tasks} allTasks={tasks} projects={[]} projectById={NO_PROJECTS} tags={[]} tagById={new Map()}
          display={{ ...DEFAULT_DISPLAY, ...display }} onSort={() => {}} empty="Nothing" actions={actions}
          onAdd={onAdd} onMenu={onMenu} bandsKey="test-bands" />
      </Router.MemoryRouter>
    </TooltipProvider>,
  ));
  await settle();
}

test("nothing is focused at first; J focuses the first row, then moves through bands and context rows", async () => {
  await mount([parent, child, other]);
  expect(focusedKey()).toBeNull();
  await press("j");
  expect(focusedKey()).toBe("doing/t900");
  await press("ArrowDown");
  expect(focusedKey()).toBe("band:todo");
  await press("j");
  expect(focusedKey()).toBe("todo/c900");
  await press("k");
  expect(focusedKey()).toBe("band:todo");
  await press("Escape");
  expect(focusedKey()).toBeNull();
});

test("← folds a focused band, → opens it, and its rows leave and rejoin the order", async () => {
  await mount([parent, child, other]);
  await press("j");
  await press("j");
  await press("ArrowLeft");
  expect(host.querySelector('[aria-label="Todo"] [aria-expanded]')?.getAttribute("aria-expanded")).toBe("false");
  await press("j");
  expect(focusedKey()).toBe("band:todo");
  await press("ArrowRight");
  await press("j");
  expect(focusedKey()).toBe("todo/c900");
});

test("S, L, ⇧P and ⇧D open the focused row's Status, Tags, Project and Due pickers", async () => {
  await mount([other]);
  await press("s");
  expect(field()).toBeNull();
  await press("j");
  for (const [key, shiftKey, placeholder] of [
    ["s", false, "Change status…"],
    ["l", false, "Change tags…"],
    ["P", true, "Move to project…"],
    ["D", true, "Set due date…"],
  ] as const) {
    await press(key, { shiftKey });
    expect(field()?.getAttribute("placeholder")).toBe(placeholder);
    await fire(field()!, "keydown", { key: "Escape" });
    await settle();
    expect(field()).toBeNull();
  }
});

test("a picker opens even when Display hides its column", async () => {
  await mount([other], { properties: ["tags"] });
  await press("j");
  await press("D", { shiftKey: true });
  expect(field()?.getAttribute("placeholder")).toBe("Set due date…");
});

test("a subtask's project is read-only and a context parent takes Enter and Space only", async () => {
  await mount([parent, child]);
  await press("j");
  await press("j");
  await press("j");
  expect(focusedKey()).toBe("todo/c900");
  await press("s");
  expect(field()).toBeNull();
  await press("j");
  expect(focusedKey()).toBe("todo/t901");
  await press("P", { shiftKey: true });
  expect(field()).toBeNull();
  await press("s");
  expect(field()).not.toBeNull();
});

test("Enter opens the task in this pane, ⌘-Enter in a new tab, Space beside", async () => {
  await mount([other]);
  await press("j");
  await press(" ");
  expect(beside).toEqual([[0, "/tasks/902?n=Other"]]);
  await press("Enter", isMac ? { metaKey: true } : { ctrlKey: true });
  expect(newTabs).toEqual(["/tasks/902?n=Other"]);
  await press("Enter");
  expect(where).toBe("/tasks/902");
});

test("keys from a text field in the list are typing, not commands", async () => {
  await mount([other], {}, () => {});
  await press("j");
  await press("c");
  const input = host.querySelector<HTMLInputElement>('input[placeholder="Task title"]');
  expect(input).not.toBeNull();
  await fire(input!, "keydown", { key: "s" });
  await settle();
  expect(field()).toBeNull();
});

test("a row no list drives (the Projects list's) opens its pickers from their own triggers", async () => {
  const actions = { onMove: () => {}, onTags: () => {}, onDue: () => {}, onRefile: () => {}, onCreateTag: async (name: string) => tag(1, name) };
  await act(async () => root.render(
    <TooltipProvider>
      <Router.MemoryRouter initialEntries={["/projects"]}>
        <TaskRow task={other} properties={["tags", "due"]} cols="grid" colsStyle={{}} now={new Date()} projects={[]}
          projectById={NO_PROJECTS} tags={[]} tagById={new Map()} actions={actions} />
      </Router.MemoryRouter>
    </TooltipProvider>,
  ));
  await settle();
  expect(field()).toBeNull();
  await fire(host.querySelector('[aria-label="Change status"]')!, "click");
  await settle();
  expect(field()?.getAttribute("placeholder")).toBe("Change status…");
});

test("an open picker follows its task to another band and goes when the task leaves the list", async () => {
  const soon = new Date(Date.now() + 3_600_000).toISOString().replace("T", " ").slice(0, 19);
  const dated = task({ id: 910, title: "Dated", column_id: "todo", due_at: soon });
  await mount([dated], { group: "due" });
  await press("j");
  await press("D", { shiftKey: true });
  expect(field()).not.toBeNull();
  await mount([{ ...dated, due_at: null }], { group: "due" });
  await settle();
  expect(field()).not.toBeNull();
  await mount([], { group: "due" });
  await settle();
  expect(field()).toBeNull();
});

test("F and ⇧V open the toolbar's Filter and Display menus, with or without a focused row", async () => {
  const menus: string[] = [];
  await mount([other], {}, undefined, (menu) => menus.push(menu));
  await press("f");
  await press("j");
  await press("V", { shiftKey: true });
  expect(menus).toEqual(["filter", "display"]);
});

test("C with grouping None starts a task at the top of the list", async () => {
  await mount([other], { group: "none" }, () => {});
  await press("c");
  const input = host.querySelector<HTMLInputElement>('input[placeholder="Task title"]');
  expect(input).not.toBeNull();
  const order = [...host.querySelectorAll<HTMLElement>('input[placeholder="Task title"], [data-list-key]')];
  expect(order.map((el) => el.dataset.listKey ?? "add")).toEqual(["add", "all/t902"]);
});

test("C on an empty list still starts a task", async () => {
  await mount([], {}, () => {});
  await press("c");
  expect(host.querySelector('input[placeholder="Task title"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Nothing");
});
