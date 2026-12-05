import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";

// AddSkillDialog mounted on its own: no page opens it (`docs/harness.md`),
// so this keeps the dialog's shell and its close path covered.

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
  Node: dom.window.Node,
  // linkedom has no NodeFilter, which Radix's focus scope walks with.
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

let createRoot: typeof import("react-dom/client").createRoot;
let AddSkillDialog: typeof import("@/components/settings/skills/add/AddSkillDialog").AddSkillDialog;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let root: Root;
let host: HTMLElement;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, MutationObserver: noopObserver });
  ({ createRoot } = await import("react-dom/client"));
  ({ AddSkillDialog } = await import("@/components/settings/skills/add/AddSkillDialog"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    // Radix's focus scope fires its unmount event on a timer: let it run on linkedom's events.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  host.remove();
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function mount(open: boolean, onOpenChange: (open: boolean) => void = () => {}) {
  await act(async () => {
    root.render(
      <TooltipProvider>
        <AddSkillDialog open={open} onOpenChange={onOpenChange} taken={new Set()} onInstalled={() => {}} />
      </TooltipProvider>,
    );
  });
}

describe("AddSkillDialog", () => {
  test("open, it starts on the link step", async () => {
    await mount(true);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Add a skill");
    expect(document.body.querySelector('[aria-label="Link to a skill"]')).not.toBeNull();
  });

  test("closed, it renders nothing", async () => {
    await mount(false);
    expect(document.body.textContent ?? "").not.toContain("Add a skill");
  });

  test("Cancel closes it through onOpenChange", async () => {
    const said: boolean[] = [];
    await mount(true, (open) => said.push(open));
    const cancel = [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel");
    expect(cancel).toBeDefined();
    await act(async () => {
      cancel!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    expect(said).toEqual([false]);
  });
});
