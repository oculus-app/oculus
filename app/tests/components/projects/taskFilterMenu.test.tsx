import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { FilterScope } from "@/components/projects/tasks/TaskFilters";
import { DEFAULT_FILTER, type TaskFilter } from "@/components/projects/tasks/filterRules";
import { UNIVERSAL_COLUMNS } from "@/components/projects/tasks/universalTasks";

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
  // linkedom has no NodeFilter, which Radix's focus scope walks with.
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let filters: typeof import("@/components/projects/tasks/TaskFilters");
let root: Root;
let host: HTMLDivElement;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  // linkedom lays nothing out: every box is empty.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  filters = await import("@/components/projects/tasks/TaskFilters");
});
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  // Radix's focus scope refocuses on a timer after unmount: let it run while linkedom is still the DOM.
  await new Promise((done) => setTimeout(done, 5));
});
afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const fire = (target: EventTarget, type: string, init: Record<string, unknown> = {}) =>
  act(async () => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    target.dispatchEvent(Object.assign(event, init));
  });
const press = (key: string, init: Record<string, unknown> = {}) => fire(field()!, "keydown", { key, ...init });
/** Types into the field. linkedom's document has no `oninput`, so React never
 *  hears an input event there: this calls the field's own change handler. */
const type = (text: string) =>
  act(async () => {
    const input = field()! as unknown as Record<string, { onChange: (e: unknown) => void }>;
    const props = Object.keys(input).find((k) => k.startsWith("__reactProps$"))!;
    input[props].onChange({ target: { value: text } });
  });
const field = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.textContent);
const click = async (el: Element) => {
  await fire(el, "pointerdown");
  await fire(el, "click");
};
const option = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.startsWith(text))!;
const chip = (field: string) => document.querySelector<HTMLElement>(`[aria-label="${field} filter"]`);

const scope: FilterScope = {
  fields: ["status", "tags", "due"],
  columns: UNIVERSAL_COLUMNS,
  tags: [
    { id: 1, name: "Exam", color: "red", position: 0 },
    { id: 2, name: "Study", color: "amber", position: 1 },
    { id: 3, name: "Admin", color: "gray", position: 2 },
  ],
};

let current: TaskFilter;
function Harness({ initial = DEFAULT_FILTER }: { initial?: TaskFilter }) {
  const [filter, setFilter] = useState(initial);
  current = filter;
  const { TaskFilterMenu, TaskFilterChips } = filters;
  return (
    <>
      <TaskFilterMenu filter={filter} onChange={setFilter} scope={scope} />
      <TaskFilterChips filter={filter} onChange={setFilter} scope={scope} />
    </>
  );
}
const open = () => click(host.querySelector("button")!);

describe("the Filter menu", () => {
  test("lists the fields, then a field's values in the same popover; Esc goes back", async () => {
    await act(async () => root.render(<Harness />));
    expect(chip("Status")).toBeNull();
    await open();
    expect(options()).toEqual(["Status", "Tags", "Due"]);
    // linkedom keeps no activeElement: record who is focused instead.
    let focused: unknown = null;
    const proto = dom.window.HTMLElement.prototype as { focus: () => void };
    const focus = proto.focus;
    proto.focus = function (this: unknown) { focused = this; };
    await click(option("Status"));
    proto.focus = focus;
    expect(options()).toEqual(["Planning", "Todo", "In progress", "Done"]);
    expect(focused).toBe(field());
    await click(option("Todo"));
    expect(current.status).toEqual(["todo"]);
    // A multi field stays open on its values.
    expect(options()).toHaveLength(4);
    await press("Escape");
    expect(options()).toEqual(["Status", "Tags", "Due"]);
    expect(host.querySelector("button")?.textContent).toContain("(1)");
  });

  test("a value typed into the field list applies in one step", async () => {
    await act(async () => root.render(<Harness />));
    await open();
    await type("exam");
    expect(options()).toEqual(["ExamTags"]);
    await press("Enter");
    expect(current.tags).toEqual([1]);
    expect(field()).toBeNull();
    expect(chip("Tags")?.textContent).toContain("include");
  });
});

describe("a filter chip", () => {
  const three = { ...DEFAULT_FILTER, status: ["todo"], tags: [1, 2], due: "week" as const };

  test("reads as a sentence, and is absent with no filter", async () => {
    await act(async () => root.render(<Harness initial={three} />));
    expect(chip("Status")?.textContent).toBe("StatusisTodo");
    expect(chip("Tags")?.textContent).toBe("Tagsinclude any ofExamStudy");
    expect(chip("Due")?.textContent).toBe("DueisThis week");
  });

  test("its operator cycles where it can and is text where it cannot", async () => {
    await act(async () => root.render(<Harness initial={three} />));
    await click(chip("Tags")!.querySelector('[aria-label^="Tags include any of"]')!);
    expect(current.tagMode).toBe("all");
    await click(chip("Status")!.querySelector('[aria-label^="Status is"]')!);
    expect(current.statusNot).toBe(true);
    expect(chip("Status")?.textContent).toBe("Statusis notTodo");
    expect(chip("Due")!.querySelector('[aria-label^="Due is"]')).toBeNull();
  });

  test("its value opens that field's values to change them", async () => {
    await act(async () => root.render(<Harness initial={three} />));
    await click(chip("Tags")!.querySelector('[aria-label="Tags: change values"]')!);
    expect(options()).toEqual(["Exam", "Study", "Admin"]);
    await click(option("Admin"));
    expect(current.tags).toEqual([1, 2, 3]);
    expect(chip("Tags")?.textContent).toBe("Tagsinclude any of3 tags");
  });

  test("× removes one filter, Clear removes them all", async () => {
    await act(async () => root.render(<Harness initial={three} />));
    await click(chip("Due")!.querySelector('[aria-label="Remove the Due filter"]')!);
    expect(current.due).toBe("any");
    expect(chip("Due")).toBeNull();
    const clear = [...host.querySelectorAll("button")].find((b) => b.textContent === "Clear")!;
    await click(clear);
    expect(current).toEqual(DEFAULT_FILTER);
    expect(host.querySelector('[aria-label="Applied filters"]')).toBeNull();
  });
});
