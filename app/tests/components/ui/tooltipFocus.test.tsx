import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, useState } from "react";
import type { Root } from "react-dom/client";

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
let ui: typeof import("@/components/ui/tooltip");
let pop: typeof import("@/components/ui/popover");
let root: Root;
let host: HTMLDivElement;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  // linkedom lays nothing out: every box is empty.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  ui = await import("@/components/ui/tooltip");
  pop = await import("@/components/ui/popover");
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
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

/** A menu button named by a tooltip, as the composer's settings button is. */
function MenuButton() {
  const [open, setOpen] = useState(false);
  const { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } = ui;
  const { Popover, PopoverContent, PopoverTrigger } = pop;
  return (
    <TooltipProvider>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button type="button" aria-label="Chat settings" />
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>Chat settings</TooltipContent>
        </Tooltip>
        <PopoverContent>
          <button type="button" data-item onClick={() => setOpen(false)}>
            Learn
          </button>
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}

const fire = (target: EventTarget, type: string, init: Record<string, unknown> = {}) =>
  act(async () => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    target.dispatchEvent(Object.assign(event, init));
  });
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const tip = () => document.querySelector('[data-slot="tooltip-content"]');
const trigger = () => host.querySelector("button")!;
const item = () => document.querySelector<HTMLElement>("[data-item]");
/** linkedom moves no focus: this is the event a real one fires. */
const focus = (el: Element) => fire(el, "focusin");
const blur = (el: Element) => fire(el, "focusout");

describe("a tooltip on a menu's trigger", () => {
  beforeEach(async () => {
    await act(async () => root.render(<MenuButton />));
  });

  test("opens when focus arrives by Tab", async () => {
    await fire(document, "keydown", { key: "Tab" });
    await focus(trigger());
    expect(tip()?.textContent).toContain("Chat settings");
    await blur(trigger());
    expect(tip()).toBeNull();
  });

  test("stays shut when a menu closed by a pick hands focus back", async () => {
    await fire(trigger(), "pointerdown");
    await fire(trigger(), "click");
    expect(item()).not.toBeNull();
    await fire(item()!, "pointerdown");
    await fire(item()!, "click");
    expect(item()).toBeNull();
    await focus(trigger());
    await wait(20);
    expect(tip()).toBeNull();
  });

  test("stays shut when Escape or Enter closed the menu, after arrows inside it", async () => {
    for (const key of ["Escape", "Enter"]) {
      await fire(document, "keydown", { key: "ArrowDown" });
      await fire(document, "keydown", { key });
      await focus(trigger());
      await wait(20);
      expect(tip()).toBeNull();
      await blur(trigger());
    }
  });

  test("still opens on hover after focus was handed back", async () => {
    await fire(document, "pointerdown");
    await focus(trigger());
    expect(tip()).toBeNull();
    await fire(trigger(), "pointermove", { pointerType: "mouse" });
    await wait(20);
    expect(tip()?.textContent).toContain("Chat settings");
  });

  test("a trigger's own focus handler still runs", async () => {
    const { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } = ui;
    let focused = 0;
    await act(async () =>
      root.render(
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger onFocus={() => focused++}>Pin</TooltipTrigger>
            <TooltipContent>Keep open</TooltipContent>
          </Tooltip>
        </TooltipProvider>,
      ),
    );
    await fire(document, "pointerdown");
    await focus(trigger());
    expect(focused).toBe(1);
    expect(tip()).toBeNull();
  });
});
