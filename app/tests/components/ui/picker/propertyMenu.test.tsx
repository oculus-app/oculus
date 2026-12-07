import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import type { PickerItem } from "@/components/ui/picker/usePickerList";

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
let picker: typeof import("@/components/ui/picker/PropertyMenu");
let button: typeof import("@/components/ui/picker/PropertyButton");
let root: Root;
let host: HTMLDivElement;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  // linkedom lays nothing out: every box is empty.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  picker = await import("@/components/ui/picker/PropertyMenu");
  button = await import("@/components/ui/picker/PropertyButton");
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
const activeRow = () => document.querySelector<HTMLElement>("[data-active]")?.textContent;

const statuses: PickerItem[] = [
  { id: "planning", label: "Planning" },
  { id: "todo", label: "Todo" },
  { id: "doing", label: "In progress" },
  { id: "done", label: "Done" },
];

describe("a single picker", () => {
  let picked: string[];
  let opens: boolean[];

  function Status() {
    const [value, setValue] = useState<string | null>("todo");
    const { PropertyMenu } = picker;
    const { PropertyButton } = button;
    return (
      <PropertyMenu
        trigger={<PropertyButton data-trigger>Todo</PropertyButton>}
        placeholder="Change status…"
        shortcut="S"
        items={statuses}
        value={value}
        numbered
        onPick={(id) => {
          picked.push(id);
          setValue(id);
        }}
        onOpenChange={(open) => opens.push(open)}
      />
    );
  }

  beforeEach(async () => {
    picked = [];
    opens = [];
    await act(async () => root.render(<Status />));
    const trigger = host.querySelector<HTMLElement>("[data-trigger]")!;
    await fire(trigger, "pointerdown");
    await fire(trigger, "click");
  });

  test("opens on its value, numbered, with the key in the field", () => {
    expect(options()).toEqual(["Planning1", "Todo2", "In progress3", "Done4"]);
    expect(activeRow()).toBe("Todo2");
    expect(document.querySelector('[aria-label="Current"]')).not.toBeNull();
    expect(document.querySelector("kbd")?.textContent).toBe("S");
  });

  test("a number picks and closes", async () => {
    await press("3");
    expect(picked).toEqual(["doing"]);
    expect(opens).toEqual([true, false]);
    expect(field()).toBeNull();
  });

  test("typing ranks and bolds; arrows wrap; Enter picks", async () => {
    await type("pro");
    expect(options()).toEqual(["In progress"]);
    expect(document.querySelector("strong")?.textContent).toBe("pro");
    // A cleared query starts back on the value, Todo.
    await type("");
    await press("ArrowUp");
    await press("ArrowUp");
    expect(activeRow()).toBe("Done4");
    await press("ArrowDown");
    expect(activeRow()).toBe("Planning1");
    await press("Enter");
    expect(picked).toEqual(["planning"]);
  });

  test("picking the current value closes without a write", async () => {
    await press("2");
    expect(picked).toEqual([]);
    expect(opens).toEqual([true, false]);
  });

  test("Esc clears the query, then closes", async () => {
    await type("do");
    await press("Escape");
    expect(field()?.value).toBe("");
    expect(opens).toEqual([true]);
    await press("Escape");
    expect(opens).toEqual([true, false]);
  });
});

describe("a multi picker", () => {
  let toggles: [string, boolean][];
  let created: string[];
  const tags: PickerItem[] = [
    { id: "exam", label: "Exam" },
    { id: "study", label: "Study" },
    { id: "reading", label: "Reading" },
  ];

  function Tags() {
    const [value, setValue] = useState(["exam", "study"]);
    const { PropertyMenu } = picker;
    return (
      <PropertyMenu
        open
        placeholder="Change tags…"
        items={tags}
        value={value}
        mixed={["reading"]}
        onToggle={(id, on) => {
          toggles.push([id, on]);
          setValue((v) => (on ? [...v, id] : v.filter((x) => x !== id)));
        }}
        onCreate={(name) => {
          created.push(name);
        }}
      />
    );
  }

  beforeEach(async () => {
    toggles = [];
    created = [];
    await act(async () => root.render(<Tags />));
  });

  test("checks held values, a dash for mixed ones, and toggles without closing", async () => {
    const checks = [...document.querySelectorAll('[role="option"]')].map((o) => o.getAttribute("aria-checked"));
    expect(checks).toEqual(["true", "true", "mixed"]);
    await press("ArrowDown");
    await press("ArrowDown");
    await press("Enter");
    expect(toggles).toEqual([["reading", true]]);
    await press("ArrowUp");
    await press("Enter");
    expect(toggles).toEqual([["reading", true], ["study", false]]);
    expect(field()).not.toBeNull();
  });

  test("Create shows only without an exact match", async () => {
    await type("exam");
    expect(options()).toEqual(["Exam"]);
    await type("exams");
    expect(options()).toEqual(["Create “exams”"]);
    await press("Enter");
    expect(created).toEqual(["exams"]);
    expect(field()?.value).toBe("");
  });

  test("Backspace on an empty query removes the last value", async () => {
    await press("Backspace");
    expect(toggles).toEqual([["study", false]]);
    await type("x");
    await press("Backspace");
    expect(toggles).toEqual([["study", false]]);
  });
});

describe("opened from outside", () => {
  test("an anchor that is not the trigger, opened by a key elsewhere", async () => {
    function Row() {
      const ref = useRef<HTMLDivElement>(null);
      const [open, setOpen] = useState(false);
      const { PropertyMenu } = picker;
      return (
        <div ref={ref} data-row tabIndex={0} onKeyDown={(e) => e.key === "s" && setOpen(true)}>
          <PropertyMenu anchor={ref} open={open} onOpenChange={setOpen} items={statuses} value="todo" onPick={() => {}} />
        </div>
      );
    }
    await act(async () => root.render(<Row />));
    expect(field()).toBeNull();
    await fire(host.querySelector("[data-row]")!, "keydown", { key: "s" });
    expect(options()).toHaveLength(4);
  });

  test("a view replaces the list, and Esc there goes back", async () => {
    function Due() {
      const [calendar, setCalendar] = useState(false);
      const { PropertyMenu } = picker;
      return (
        <PropertyMenu
          open
          items={[{ id: "pick", label: "Pick a date…" }]}
          value={null}
          onPick={(id) => {
            if (id !== "pick") return;
            setCalendar(true);
            return false;
          }}
          view={calendar ? <div data-calendar /> : undefined}
          onBack={() => setCalendar(false)}
        />
      );
    }
    await act(async () => root.render(<Due />));
    await press("Enter");
    expect(document.querySelector("[data-calendar]")).not.toBeNull();
    expect(field()).toBeNull();
    await fire(document.body, "keydown", { key: "Escape" });
    expect(document.querySelector("[data-calendar]")).toBeNull();
    expect(field()).not.toBeNull();
  });
});

describe("the property button", () => {
  test("a real button; an empty one carries its placeholder hidden until hover", async () => {
    const { PropertyButton } = button;
    await act(async () =>
      root.render(
        <>
          <PropertyButton empty placeholder="Set due" />
          <PropertyButton size="row" label="Status">In progress</PropertyButton>
        </>,
      ),
    );
    const [empty, row] = host.querySelectorAll("button");
    expect(empty.getAttribute("type")).toBe("button");
    expect(empty.querySelector(".invisible")?.textContent).toBe("Set due");
    expect(row.textContent).toBe("StatusIn progress");
  });
});
