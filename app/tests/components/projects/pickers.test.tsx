import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { DEFAULT_COLUMNS, type DbProject, type DbTaskTag, type ProjectColumn } from "@/lib/planning/projects";
import { tag, task } from "./fixtures";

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
let status: typeof import("@/components/projects/board/StatusPill");
let tags: typeof import("@/components/projects/tags/TagPicker");
let projects: typeof import("@/components/projects/nav/ProjectPicker");
let cells: typeof import("@/components/projects/lists/TaskCells");
let root: Root;
let host: HTMLDivElement;
// The pickers read tag counts and subject names from a database the tests lack.
let quiet: ReturnType<typeof spyOn>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getComputedStyle: globals.getComputedStyle, ResizeObserver: noopObserver, MutationObserver: noopObserver });
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  ({ createRoot } = await import("react-dom/client"));
  status = await import("@/components/projects/board/StatusPill");
  tags = await import("@/components/projects/tags/TagPicker");
  projects = await import("@/components/projects/nav/ProjectPicker");
  cells = await import("@/components/projects/lists/TaskCells");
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
const open = async (label: string) => {
  const trigger = host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
  await fire(trigger, "pointerdown");
  await fire(trigger, "click");
};
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

function project(id: number, name: string, over: Partial<DbProject> = {}): DbProject {
  return {
    id, name, subject_id: null, subject_code: null, brief: null, status: "active", starts_at: null, due_at: null,
    columns: DEFAULT_COLUMNS.map((c) => ({ ...c })), tags: [], event_id: null, position: id, source: "manual",
    created_at: "2026-10-01 00:00:00", updated_at: "2026-10-01 00:00:00", ...over,
  };
}

const SUBJECTS = [
  { id: 1, code: "MULT20015_2026_SM2", name: "Quantum Computing" },
  { id: 2, code: "COMP30027_2026_SM2", name: "Machine Learning" },
];
const PROJECTS = [
  project(10, "Notes", {}),
  project(11, "Assignment 2", { subject_id: 2, subject_code: "COMP30027_2026_SM2" }),
  project(12, "Exam revision", { subject_id: 1, subject_code: "MULT20015_2026_SM2" }),
  project(13, "Old lab", { subject_id: 1, subject_code: "MULT20015_2026_SM2", status: "archived" }),
  project(14, "Assignment 3", { subject_id: 2, subject_code: "COMP30027_2026_SM2" }),
];

describe("item builders", () => {
  test("statusItems lists the board's columns in order", () => {
    const board: ProjectColumn[] = [...DEFAULT_COLUMNS, { id: "review", name: "Review", kind: "active" }];
    expect(status.statusItems(board).map((i) => [i.id, i.label])).toEqual([
      ["backlog", "Planning"], ["todo", "Todo"], ["doing", "In progress"], ["done", "Done"], ["review", "Review"],
    ]);
  });

  test("tagItems hints a count only where a task carries the tag", () => {
    const items = tags.tagItems([tag(1, "Exam"), tag(2, "Study")], new Map([[1, 3]]));
    expect(items.map((i) => [i.id, i.label, i.hint])).toEqual([["1", "Exam", "3"], ["2", "Study", undefined]]);
  });

  test("projectItems: No project, the current subject first, others by subject, Personal, then Archived", () => {
    const items = projects.projectItems(PROJECTS, SUBJECTS, 11);
    expect(items.map((i) => [i.label, i.section])).toEqual([
      ["No project", undefined],
      ["Assignment 2", "COMP30027"],
      ["Assignment 3", "COMP30027"],
      ["Exam revision", "MULT20015"],
      ["Notes", "Personal"],
      ["Old lab", "Archived"],
    ]);
    expect(items.find((i) => i.label === "Exam revision")?.keywords).toEqual(["MULT20015_2026_SM2", "Quantum Computing"]);
    expect(items.map((i) => i.hint).filter(Boolean)).toEqual(["MULT20015"]);
  });

  test("projectItems keeps the subjects' order when the task is unfiled", () => {
    const items = projects.projectItems(PROJECTS, SUBJECTS, null);
    expect(items.map((i) => i.section)).toEqual([undefined, "MULT20015", "COMP30027", "COMP30027", "Personal", "Archived"]);
  });
});

describe("StatusPill", () => {
  test("opens on the board's numbered columns and a number moves the task", async () => {
    const picks: string[] = [];
    await act(async () => root.render(<status.StatusPill project={null} columnId="todo" onPick={(id) => picks.push(id)} />));
    await open("Change status");
    expect(options()).toEqual(["Planning1", "Todo2", "In progress3", "Done4"]);
    expect(field()?.placeholder).toBe("Change status…");
    expect(document.querySelector("kbd")?.textContent).toBe("S");
    await press("3");
    expect(picks).toEqual(["doing"]);
    expect(field()).toBeNull();
  });

  test("searches the columns", async () => {
    await act(async () => root.render(<status.StatusPill project={null} columnId="todo" onPick={() => {}} glyphOnly />));
    await open("Change status");
    await type("prog");
    expect(options()).toEqual(["In progress"]);
  });
});

describe("TagPicker", () => {
  const registry: DbTaskTag[] = [tag(1, "Exam"), tag(2, "Study")];

  function Tags({ onCreate }: { onCreate: (name: string) => Promise<DbTaskTag> }) {
    const { TagPicker } = tags;
    return (
      <TagPicker tags={registry} value={changes.at(-1) ?? [1]} onChange={(ids) => changes.push(ids)} onCreate={onCreate}>
        <button type="button" aria-label="Add tag" />
      </TagPicker>
    );
  }
  let changes: number[][];
  beforeEach(() => {
    changes = [];
  });

  test("toggles with checkboxes and stays open", async () => {
    await act(async () => root.render(<Tags onCreate={async (name) => tag(3, name)} />));
    await open("Add tag");
    const checks = [...document.querySelectorAll('[role="option"]')].map((o) => o.getAttribute("aria-checked"));
    expect(checks).toEqual(["true", "false"]);
    await press("ArrowDown");
    await press("Enter");
    expect(changes).toEqual([[1, 2]]);
    expect(field()).not.toBeNull();
  });

  test("creates a tag that no name matches, then selects it", async () => {
    const made: string[] = [];
    await act(async () => root.render(<Tags onCreate={async (name) => (made.push(name), tag(3, name))} />));
    await open("Add tag");
    await type("exam");
    expect(options()).toEqual(["Exam"]);
    await type("Reading  list");
    expect(options()).toEqual(["Create “Reading list”"]);
    await press("Enter");
    await settle();
    expect(made).toEqual(["Reading list"]);
    expect(changes).toEqual([[1, 3]]);
    expect(field()?.value).toBe("");
  });

  test("a failed create says why inside the menu", async () => {
    await act(async () => root.render(<Tags onCreate={async () => { throw new Error("name too long"); }} />));
    await open("Add tag");
    await type("x".repeat(5));
    await press("Enter");
    await settle();
    expect(document.body.textContent).toContain("name too long");
    expect(changes).toEqual([]);
  });
});

describe("ProjectPicker", () => {
  function Picker({ value, picks }: { value: number | null; picks: (number | null)[] }) {
    const { ProjectPicker } = projects;
    return (
      <ProjectPicker projects={PROJECTS} value={value} onPick={(id) => picks.push(id)}>
        <button type="button" aria-label="Change project" />
      </ProjectPicker>
    );
  }

  test("folds Archived; picking No project unfiles", async () => {
    const picks: (number | null)[] = [];
    await act(async () => root.render(<Picker value={12} picks={picks} />));
    await open("Change project");
    expect(options()).not.toContain("Old labMULT20015");
    const fold = document.querySelector<HTMLElement>('[role="listbox"] [aria-expanded]')!;
    expect(fold.textContent).toBe("Archived(1)");
    await fire(fold, "click");
    expect(options()).toContain("Old labMULT20015");
    expect(document.querySelector("kbd")?.textContent).toBe("⇧P");
    await press("1");
    expect(picks).toEqual([]);
    await fire([...document.querySelectorAll<HTMLElement>('[role="option"]')][0], "click");
    expect(picks).toEqual([null]);
  });

  test("an archived current project opens with Archived unfolded", async () => {
    await act(async () => root.render(<Picker value={13} picks={[]} />));
    await open("Change project");
    expect(options()).toContain("Old labMULT20015");
  });

  test("a sub-task's project is text, not a picker", async () => {
    const sub = task({ id: 5, parent_id: 4, project_id: 12, project_name: "Exam revision", project_subject_code: "MULT20015_2026_SM2" });
    await act(async () => root.render(<cells.ProjectCell task={sub} projects={PROJECTS} onRefile={() => {}} />));
    expect(host.querySelector('[aria-label="Change project"]')).toBeNull();
    expect(host.textContent).toContain("Exam revision");
    const top = task({ id: 4, project_id: 12, project_name: "Exam revision" });
    await act(async () => root.render(<cells.ProjectCell task={top} projects={PROJECTS} onRefile={() => {}} />));
    expect(host.querySelector('[aria-label="Change project"]')).not.toBeNull();
  });
});
