import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { pinDisplayLocale } from "@/lib/format/locale";
import { DEFAULT_COLUMNS, type DbProject } from "@/lib/planning/projects";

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
let subjectPicker: typeof import("@/components/projects/fields/SubjectPicker");
let statusPicker: typeof import("@/components/projects/page/ProjectStatusPicker");
let ProjectDateButton: typeof import("@/components/projects/page/ProjectDateButton").ProjectDateButton;
let DateTimePanel: typeof import("@/components/projects/fields/DateTimePanel").DateTimePanel;
let root: Root;
let host: HTMLDivElement;
// Radix warns about missing descriptions and the like under linkedom.
let quiet: ReturnType<typeof spyOn>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  // linkedom lays nothing out: every box is empty.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  subjectPicker = await import("@/components/projects/fields/SubjectPicker");
  statusPicker = await import("@/components/projects/page/ProjectStatusPicker");
  ({ ProjectDateButton } = await import("@/components/projects/page/ProjectDateButton"));
  ({ DateTimePanel } = await import("@/components/projects/fields/DateTimePanel"));
  pinDisplayLocale("en-AU");
});
beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  quiet.mockRestore();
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
const field = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const press = (key: string) => fire(field()!, "keydown", { key });
/** linkedom's document has no `oninput`, so this calls the field's own change handler. */
const type = (text: string) =>
  act(async () => {
    const input = field()! as unknown as Record<string, { onChange: (e: unknown) => void }>;
    const props = Object.keys(input).find((k) => k.startsWith("__reactProps$"))!;
    input[props].onChange({ target: { value: text } });
  });
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.textContent);
const activeRow = () => document.querySelector<HTMLElement>("[data-active]")?.textContent;
const open = async (label: string) => {
  const trigger = host.querySelector<HTMLElement>(`[aria-label^="${label}"]`)!;
  await fire(trigger, "pointerdown");
  await fire(trigger, "click");
};
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

function project(over: Partial<DbProject> = {}): DbProject {
  return {
    id: 1, name: "Assignment 2", subject_id: null, subject_code: null, brief: null, status: "active", starts_at: null, due_at: null,
    columns: DEFAULT_COLUMNS.map((c) => ({ ...c })), tags: [], event_id: null, position: 1, source: "manual",
    created_at: "2026-10-01 00:00:00", updated_at: "2026-10-01 00:00:00", ...over,
  };
}

const SUBJECTS = [
  { id: 1, code: "MULT20015_2026_SM2", name: "Quantum Computing (MULT20015_2026_SM2)", is_current: true },
  { id: 2, code: "COMP30027_2026_SM1", name: "Machine Learning", is_current: false },
  { id: 3, code: "COMP30024_2026_SM2", name: "Artificial Intelligence", is_current: true },
];

describe("subjectItems", () => {
  test("Personal, this term's subjects, then past ones in their own section", () => {
    const items = subjectPicker.subjectItems(SUBJECTS);
    expect(items.map((i) => [i.id, i.label, i.hint, i.section])).toEqual([
      ["personal", "Personal", undefined, undefined],
      ["1", "Quantum Computing", "MULT20015", undefined],
      ["3", "Artificial Intelligence", "COMP30024", undefined],
      ["2", "Machine Learning", "COMP30027", subjectPicker.PAST_SUBJECTS],
    ]);
  });

  test("a subject matches its display code and raw code", () => {
    const item = subjectPicker.subjectItems(SUBJECTS).find((i) => i.id === "1")!;
    expect(item.keywords).toEqual(["MULT20015", "MULT20015_2026_SM2"]);
  });
});

describe("SubjectPicker", () => {
  let picks: (number | null)[];
  const render = (value: number | null) =>
    act(async () =>
      root.render(
        <subjectPicker.SubjectPicker subjects={SUBJECTS} value={value} onPick={(id) => picks.push(id)}>
          <button type="button" aria-label="Subject" />
        </subjectPicker.SubjectPicker>,
      ),
    );
  beforeEach(() => {
    picks = [];
  });

  test("folds past subjects, and a query finds them by code or name", async () => {
    await render(null);
    await open("Subject");
    expect(options()).toEqual(["Personal", "Quantum ComputingMULT20015", "Artificial IntelligenceCOMP30024"]);
    expect(document.body.textContent).toContain("Past subjects(1)");
    await type("comp30027");
    expect(options()).toEqual(["Machine LearningCOMP30027"]);
    await type("intell");
    expect(options()).toEqual(["Artificial IntelligenceCOMP30024"]);
    await press("Enter");
    expect(picks).toEqual([3]);
    expect(field()).toBeNull();
  });

  test("a past subject's fold starts open when it holds the value, and Personal picks null", async () => {
    await render(2);
    await open("Subject");
    expect(activeRow()).toBe("Machine LearningCOMP30027");
    expect(options()).toContain("Machine LearningCOMP30027");
    await type("pers");
    await press("Enter");
    expect(picks).toEqual([null]);
  });
});

describe("ProjectStatusPicker", () => {
  let changes: string[];
  const render = (over: Partial<DbProject>, shown: "active" | "complete" | "archived") =>
    act(async () =>
      root.render(<statusPicker.ProjectStatusPicker project={project(over)} shown={shown} onChange={(s) => changes.push(s)} />),
    );
  beforeEach(() => {
    changes = [];
  });

  test("the button shows the derived status; Archived writes archived", async () => {
    await render({}, "complete");
    expect(host.textContent).toBe("Complete");
    await open("Status");
    expect(options()).toEqual(["ActiveEvery task is done1", "Archived2"]);
    await press("2");
    expect(changes).toEqual(["archived"]);
  });

  test("an archived project unarchives through Active; the current value writes nothing", async () => {
    await render({ status: "archived" }, "archived");
    await open("Status");
    expect(activeRow()).toBe("Archived2");
    await press("Enter");
    expect(changes).toEqual([]);
    await open("Status");
    await press("1");
    expect(changes).toEqual(["active"]);
  });
});

describe("a project's dates", () => {
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

  test("Due can't be on or before the project's start", async () => {
    const commits: (string | null)[] = [];
    await act(async () =>
      root.render(<ProjectDateButton project={project({ starts_at: inDays(3) })} kind="due" quiet={false} onCommit={(iso) => commits.push(iso)} />),
    );
    await open("Due date");
    await type("today");
    expect(options()[0]).toContain("On or before the start");
    await press("Enter");
    expect(commits).toEqual([]);
    await type("in 10 days");
    await press("Enter");
    expect(commits).toHaveLength(1);
  });

  test("Start can't be on or after the project's due date", async () => {
    await act(async () =>
      root.render(<ProjectDateButton project={project({ due_at: inDays(3) })} kind="start" quiet={false} onCommit={() => {}} />),
    );
    await open("Start date");
    await type("in 10 days");
    expect(options()[0]).toContain("On or after the due date");
    expect(activeRow()).toBeUndefined();
  });

  test("a Complete or Archived project's due date is muted, not red", async () => {
    await act(async () =>
      root.render(<ProjectDateButton project={project({ due_at: inDays(-2) })} kind="due" quiet onCommit={() => {}} />),
    );
    const button = host.querySelector("button")!;
    expect(button.className).toContain("text-muted-foreground");
    expect(button.className).not.toContain("text-destructive");
  });
});

describe("the calendar", () => {
  test("weeks start on Monday", async () => {
    // 1 December 2026 is a Tuesday: a Monday week opens on 30 November.
    await act(async () => root.render(<DateTimePanel value="2026-12-01" onCommit={() => {}} />));
    for (let i = 0; i < 5 && !host.querySelector("[data-day]"); i++) await settle();
    const weekdays = [...host.querySelectorAll("th")].map((th) => th.getAttribute("aria-label"));
    expect(weekdays[0]).toBe("Monday");
    expect(weekdays.at(-1)).toBe("Sunday");
    expect(host.querySelector("[data-day]")?.getAttribute("data-day")).toBe("2026-11-30");
  });
});
