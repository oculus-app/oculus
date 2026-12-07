import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import { pinDisplayLocale } from "@/lib/format/locale";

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
let DatePicker: typeof import("@/components/projects/fields/DatePicker").DatePicker;
let root: Root;
let host: HTMLDivElement;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  // linkedom lays nothing out: every box is empty.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  ({ DatePicker } = await import("@/components/projects/fields/DatePicker"));
  pinDisplayLocale("en-AU");
});
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
afterAll(() => {
  pinDisplayLocale(undefined);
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
const activeRow = () => document.querySelector<HTMLElement>("[data-active]")?.textContent;


const p = (n: number) => String(n).padStart(2, "0");
const local = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
/** Local "YYYY-MM-DD" n days from today. */
const dayFrom = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

let commits: (string | null)[];
async function open(props: { kind?: "due" | "start"; value?: string | null; other?: string | null } = {}) {
  commits = [];
  await act(async () =>
    root.render(
      <DatePicker
        kind={props.kind ?? "due"}
        value={props.value ?? null}
        other={props.other}
        onCommit={(iso) => commits.push(iso)}
        trigger={<button type="button" data-trigger>Due</button>}
      />,
    ),
  );
  const trigger = host.querySelector<HTMLElement>("[data-trigger]")!;
  await fire(trigger, "pointerdown");
  await fire(trigger, "click");
}

describe("the date picker", () => {
  test("lists the quick picks, the key and the hint; no Remove without a value", async () => {
    await open();
    expect(options().map((o) => o?.replace(/(Today|Tomorrow|End of this week|Next week).*/, "$1"))).toEqual([
      "Today",
      "Tomorrow",
      "End of this week",
      "Next week",
      "Pick a date…",
    ]);
    expect(document.querySelector("kbd")?.textContent).toBe("⇧D");
    expect(document.body.textContent).toContain("Try “fri 5pm”, “12 dec”, “in 3 days”");
  });

  test("a typed date leads with its resolved date, and Enter writes it", async () => {
    await open();
    await type("tomorrow 5pm");
    expect(options()[0]).toMatch(/^Tomorrow.*5:00 pm$/);
    expect(activeRow()).toBe(options()[0]);
    await press("Enter");
    expect(commits.map((c) => c && local(c))).toEqual([`${dayFrom(1)} 17:00`]);
    expect(field()).toBeNull();
  });

  test("a quick pick writes at the default time: 23:59 for due, the morning for a start", async () => {
    await open();
    await press("ArrowDown");
    await press("Enter");
    expect(local(commits[0]!)).toBe(`${dayFrom(1)} 23:59`);
    await open({ kind: "start" });
    await press("Enter");
    expect(local(commits[0]!)).toBe(`${dayFrom(0)} 09:00`);
    expect(document.querySelector("kbd")).toBeNull();
  });

  test("text it can't read says so, and Enter picks nothing", async () => {
    await open();
    await type("whenever");
    expect(options()[0]).toContain("Not a date this reads");
    expect(activeRow()).toBeUndefined();
    await press("Enter");
    expect(commits).toEqual([]);
    expect(field()).not.toBeNull();
  });

  test("Remove clears a set date", async () => {
    await open({ value: new Date(2030, 0, 1, 23, 59).toISOString() });
    expect(options().at(-1)).toBe("Remove due date");
    await press("ArrowUp");
    await press("Enter");
    expect(commits).toEqual([null]);
  });

  test("a due date on or before the start is disabled with why", async () => {
    await open({ other: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    expect(options()[0]).toContain("On or before the start");
    await type("in 10 days");
    expect(activeRow()).toBe(options()[0]);
    await type("today");
    expect(options()[0]).toContain("On or before the start");
    expect(activeRow()).toBeUndefined();
  });

  test("Pick a date… swaps the list for the calendar in the same popover, and its back row returns", async () => {
    await open();
    const pickRow = options().findIndex((o) => o === "Pick a date…");
    for (let i = 0; i < pickRow; i++) await press("ArrowDown");
    await press("Enter");
    expect(field()).toBeNull();
    expect(document.body.textContent).toContain("Due date");
    expect(document.body.textContent).toContain("Time");
    expect(commits).toEqual([]);
    const back = [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Due date")!;
    await fire(back, "click");
    expect(field()).not.toBeNull();
  });
});
