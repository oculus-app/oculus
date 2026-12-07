import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { DbTaskWithProject } from "@/lib/planning/projects";
import type { TasksDisplay } from "@/components/projects/display/settings";
import { isMac } from "@/lib/platform";
import { NO_PROJECTS, tag, task } from "./fixtures";
import { restoreGlobals } from "../restoreGlobals";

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
  // The context menu places itself by a point rect.
  DOMRect: { fromRect: (r: object) => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, ...r }) },
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

mock.module("@/components/projects/lists/openTask", () => ({
  toggleBeside: () => true,
  openInNewTab: () => {},
}));

let createRoot: typeof import("react-dom/client").createRoot;
let Router: typeof import("react-router-dom");
let TasksTable: typeof import("@/components/projects/lists/TasksTable").TasksTable;
let useTaskActions: typeof import("@/components/projects/tasks/useTaskActions").useTaskActions;
let useProjectsStore: typeof import("@/stores/planning/projectsStore").useProjectsStore;
let useDockStore: typeof import("@/stores/planning/dockStore").useDockStore;
let DEFAULT_DISPLAY: TasksDisplay;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let root: Root;
let host: HTMLDivElement;
let quiet: ReturnType<typeof spyOn>;
let restoreStore: Record<string, unknown>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  Router = await import("react-router-dom");
  ({ TasksTable } = await import("@/components/projects/lists/TasksTable"));
  ({ useTaskActions } = await import("@/components/projects/tasks/useTaskActions"));
  ({ useProjectsStore } = await import("@/stores/planning/projectsStore"));
  ({ useDockStore } = await import("@/stores/planning/dockStore"));
  ({ DEFAULT_DISPLAY } = await import("@/components/projects/display/settings"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  const s = useProjectsStore.getState();
  restoreStore = { moveTask: s.moveTask, updateTask: s.updateTask, refileTask: s.refileTask, deleteTask: s.deleteTask };
});
beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  moves.length = 0;
  updates.length = 0;
  useProjectsStore.setState({
    moveTask: async (id: number, columnId: string, before: number | null) => void moves.push([id, columnId, before]),
    updateTask: async (id: number, patch: object) => void updates.push([id, patch]),
    refileTask: async () => {},
    deleteTask: async () => {},
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  // Radix's focus scopes refocus on a timer after unmount; let it run while the DOM globals are still linkedom's.
  await new Promise((r) => setTimeout(r, 10));
  host.remove();
  quiet.mockRestore();
});
afterAll(() => {
  useProjectsStore.setState(restoreStore);
  return restoreGlobals(globals, previous);
});

const moves: [number, string, number | null][] = [];
const updates: [number, object][] = [];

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
const rowEl = (key: string) => host.querySelector<HTMLElement>(`[data-list-key="${key}"]`)!;
const checked = () =>
  [...host.querySelectorAll<HTMLElement>('[role="checkbox"][aria-checked="true"]')].map((b) => b.closest<HTMLElement>("[data-list-key]")!.dataset.listKey);
const focusedKey = () => host.querySelector<HTMLElement>('[data-list-key][class*="inset_2px"]')?.dataset.listKey ?? null;
const bar = () => host.querySelector<HTMLElement>('[role="toolbar"][aria-label="Selected tasks"]');
const field = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const option = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.startsWith(label));
const menuText = () => document.querySelector('[data-slot="context-menu-content"]')?.textContent ?? null;

let where = "";
function Where() {
  where = Router.useLocation().pathname;
  return null;
}

function Table({ tasks, display }: { tasks: DbTaskWithProject[]; display: TasksDisplay }) {
  const actions = useTaskActions(tasks);
  return (
    <TasksTable tasks={tasks} allTasks={tasks} projects={[]} projectById={NO_PROJECTS} tags={[tag(1, "Exam"), tag(2, "Study")]}
      tagById={new Map([[1, tag(1, "Exam")], [2, tag(2, "Study")]])} display={display} onSort={() => {}} empty="Nothing"
      actions={actions} bandsKey="test-bands" />
  );
}

async function mount(tasks: DbTaskWithProject[], display: Partial<TasksDisplay> = {}) {
  await act(async () => root.render(
    <TooltipProvider>
      <Router.MemoryRouter initialEntries={["/tasks"]}>
        <Where />
        <Table tasks={tasks} display={{ ...DEFAULT_DISPLAY, ...display }} />
      </Router.MemoryRouter>
    </TooltipProvider>,
  ));
  await settle();
}

const a = task({ id: 801, title: "Alpha", column_id: "todo", tag_ids: [1, 2] });
const b = task({ id: 802, title: "Beta", column_id: "todo", tag_ids: [1] });
const c = task({ id: 803, title: "Gamma", column_id: "doing" });

test("X selects and unselects the focused row, and the bar comes and goes with it", async () => {
  await mount([a, b, c]);
  expect(bar()).toBeNull();
  await press("j");
  await press("x");
  expect(checked()).toEqual(["doing/t803"]);
  expect(bar()?.textContent).toContain("1 selected");
  await press("x");
  expect(checked()).toEqual([]);
});

test("⇧-click on a row's title toggles it without opening the task", async () => {
  await mount([a, b, c]);
  const link = rowEl("todo/t801").querySelector("a")!;
  await fire(link, "click", { shiftKey: true, button: 0 });
  await settle();
  expect(where).toBe("/tasks");
  expect(checked()).toEqual(["todo/t801"]);
  expect(rowEl("todo/t801").className).toContain("bg-brand/13");
  await fire(rowEl("todo/t802"), "click", { shiftKey: true, button: 0 });
  await settle();
  expect(bar()?.textContent).toContain("2 selected");
});

test("a task under two tag bands is selected in both", async () => {
  await mount([a, b], { group: "tag" });
  const exam = [...host.querySelectorAll<HTMLElement>("[data-list-key]")].find((el) => el.dataset.listKey?.endsWith("/t801"))!;
  await fire(exam.querySelector('[role="checkbox"]')!, "click");
  await settle();
  expect(checked().length).toBe(2);
  expect(new Set(checked().map((k) => k!.split("/")[1]))).toEqual(new Set(["t801"]));
});

test("a task the filters drop leaves the selection; the rest stay", async () => {
  await mount([a, b, c]);
  await fire(rowEl("todo/t801"), "click", { shiftKey: true });
  await fire(rowEl("todo/t802"), "click", { shiftKey: true });
  await settle();
  await mount([b, c]);
  expect(checked()).toEqual(["todo/t802"]);
  expect(bar()?.textContent).toContain("1 selected");
});

test("with a selection S opens the bar's Status picker, and a pick moves each task in turn", async () => {
  await mount([a, b, c]);
  await fire(rowEl("todo/t801"), "click", { shiftKey: true });
  await fire(rowEl("doing/t803"), "click", { shiftKey: true });
  await settle();
  await press("s");
  expect(field()?.getAttribute("placeholder")).toBe("Change status…");
  expect(document.body.textContent).toContain("set for 2 tasks");
  await fire(option("Done")!, "click");
  await settle();
  // Each task appends after the one moved into Done before it.
  expect(moves).toEqual([[801, "done", null], [803, "done", 801]]);
  expect(checked().length).toBe(2);
});

test("the bar's Tags picker marks a tag every task has and one only some have, and adds it to all", async () => {
  await mount([a, b]);
  await fire(rowEl("todo/t801"), "click", { shiftKey: true });
  await fire(rowEl("todo/t802"), "click", { shiftKey: true });
  await settle();
  await press("l");
  const marks = Object.fromEntries([...document.querySelectorAll('[role="option"]')].map((o) => [o.textContent, o.getAttribute("aria-checked")]));
  expect(marks).toEqual({ Exam: "true", Study: "mixed" });
  await fire(option("Study")!, "click");
  await settle();
  expect(updates).toEqual([[802, { tagIds: [1, 2] }]]);
  // A second toggle before the list re-reads builds on the first: 802 keeps Study.
  await fire(option("Exam")!, "click");
  await settle();
  expect(updates.slice(1)).toEqual([[801, { tagIds: [2] }], [802, { tagIds: [2] }]]);
});

test("Esc clears the selection first, then the focus", async () => {
  await mount([a, b, c]);
  await press("j");
  await press("x");
  expect(focusedKey()).toBe("doing/t803");
  await press("Escape");
  expect(checked()).toEqual([]);
  expect(focusedKey()).toBe("doing/t803");
  await press("Escape");
  expect(focusedKey()).toBeNull();
});

test("right-click on a selected row acts on the selection; on another row, on that row alone", async () => {
  await mount([a, b, c]);
  await fire(rowEl("todo/t801"), "click", { shiftKey: true });
  await fire(rowEl("todo/t802"), "click", { shiftKey: true });
  await settle();
  await fire(rowEl("todo/t801"), "contextmenu", { clientX: 10, clientY: 10, button: 2 });
  await settle();
  expect(menuText()).toContain("2 selected tasks");
  expect(menuText()).not.toContain("Open beside");
  expect(menuText()).toContain("Delete 2 tasks…");
  await fire(document.body, "keydown", { key: "Escape" });
  await settle();

  await fire(rowEl("doing/t803"), "contextmenu", { clientX: 10, clientY: 10, button: 2 });
  await settle();
  expect(menuText()).toContain("Open beside");
  expect(menuText()).toContain("Delete…");
  expect(checked()).toEqual(["todo/t801", "todo/t802"]);
});

test("a context parent has a checkbox and can be selected by click, X, ⌘-click and ⇧-click", async () => {
  const parent = task({ id: 810, title: "Parent", column_id: "doing" });
  const kid = task({ id: 811, parent_id: 810, title: "Kid", column_id: "todo" });
  await mount([parent, kid]);
  const box = rowEl("todo/c810").querySelector('[role="checkbox"]');
  expect(box).not.toBeNull();
  // Clicking the context parent's checkbox selects it across both copies without navigating.
  await fire(box!, "click");
  await settle();
  expect(checked()).toEqual(["doing/t810", "todo/c810"]);
  expect(where).toBe("/tasks");
  // ⇧-click onto its subtask selects the subtask too.
  await fire(rowEl("todo/t811"), "click", { shiftKey: true, button: 0 });
  await settle();
  expect(checked()).toEqual(["doing/t810", "todo/c810", "todo/t811"]);
  // X on the focused context parent toggles it back off.
  await fire(rowEl("todo/c810"), "click", { shiftKey: false });
  await press("Escape");
  await fire(rowEl("todo/c810").querySelector('[role="checkbox"]')!, "click");
  await press("x");
  expect(checked()).toEqual([]);
});

test("⇧-click selects every visible selectable row between anchor and target, skipping context parents", async () => {
  const d = task({ id: 804, title: "Delta", column_id: "todo" });
  await mount([a, b, c, d]);
  // Visual order: doing/t803, todo/t801, todo/t802, todo/t804.
  await fire(rowEl("doing/t803").querySelector('[role="checkbox"]')!, "click");
  await fire(rowEl("todo/t804"), "click", { shiftKey: true, button: 0 });
  await settle();
  expect(checked()).toEqual(["doing/t803", "todo/t801", "todo/t802", "todo/t804"]);
  // Adjusting the shift-click end shrinks the range back.
  await fire(rowEl("todo/t801"), "click", { shiftKey: true, button: 0 });
  await settle();
  expect(checked()).toEqual(["doing/t803", "todo/t801"]);
  expect(where).toBe("/tasks");
});

test("⌘-click toggles individual rows without navigating and marks the link data-tab-skip", async () => {
  const mod = isMac ? { metaKey: true } : { ctrlKey: true };
  await mount([a, b, c]);
  const link = rowEl("doing/t803").querySelector("a")!;
  expect(link.hasAttribute("data-tab-skip")).toBe(true);
  await fire(link, "click", { ...mod, button: 0 });
  await fire(rowEl("todo/t802").querySelector("a")!, "click", { ...mod, button: 0 });
  await settle();
  expect(checked()).toEqual(["doing/t803", "todo/t802"]);
  expect(where).toBe("/tasks");
  // Clicking again removes it.
  await fire(link, "click", { ...mod, button: 0 });
  await settle();
  expect(checked()).toEqual(["todo/t802"]);
});

test("⇧↓ and ⇧↑ extend and shrink the selection across bands", async () => {
  await mount([a, b, c]);
  await press("j");
  await press("ArrowDown", { shiftKey: true });
  expect(checked()).toEqual(["doing/t803", "todo/t801"]);
  await press("ArrowDown", { shiftKey: true });
  expect(checked()).toEqual(["doing/t803", "todo/t801", "todo/t802"]);
  await press("ArrowUp", { shiftKey: true });
  expect(checked()).toEqual(["doing/t803", "todo/t801"]);
});

test("selection publishes unique ids with titles to dockStore, drops filtered-out tasks, and clears on unmount", async () => {
  await mount([a, b], { group: "tag" });
  const exam = [...host.querySelectorAll<HTMLElement>("[data-list-key]")].find((el) => el.dataset.listKey?.endsWith("/t801"))!;
  await fire(exam.querySelector('[role="checkbox"]')!, "click");
  await settle();
  // Shown under two tag bands, published once by id with title.
  expect(useDockStore.getState().selected[0]).toEqual([{ id: 801, title: "Alpha" }]);

  // Dropping 801 from the listed tasks drops it from dockStore too.
  await mount([b], { group: "tag" });
  expect(useDockStore.getState().selected[0]).toBeUndefined();

  await fire(host.querySelector('[role="checkbox"]')!, "click");
  await settle();
  expect(useDockStore.getState().selected[0]).toEqual([{ id: 802, title: "Beta" }]);

  await act(async () => root.unmount());
  expect(useDockStore.getState().selected[0]).toBeUndefined();
});
