import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { DEFAULT_COLUMNS, type DbProject, type DbProjectTask, type DbTaskTag } from "@/lib/planning/projects";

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
let MemoryRouter: typeof import("react-router-dom").MemoryRouter;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let props: typeof import("@/components/projects/task/TaskProperties");
let subtasks: typeof import("@/pages/work/task/Subtasks");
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
  ({ MemoryRouter } = await import("react-router-dom"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  props = await import("@/components/projects/task/TaskProperties");
  subtasks = await import("@/pages/work/task/Subtasks");
});
beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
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
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.textContent);
const button = (prefix: string) => host.querySelector<HTMLButtonElement>(`[aria-label^="${prefix}"]`);
const open = async (prefix: string) => {
  const trigger = button(prefix)!;
  await fire(trigger, "pointerdown");
  await fire(trigger, "click");
};
const render = (node: ReactNode) =>
  act(async () =>
    root.render(
      <MemoryRouter>
        <TooltipProvider>{node}</TooltipProvider>
      </MemoryRouter>,
    ),
  );
/** linkedom's document has no `oninput`, so this calls the input's own change handler. */
const typeInto = (input: HTMLInputElement, text: string) =>
  act(async () => {
    const own = input as unknown as Record<string, { onChange: (e: unknown) => void }>;
    const key = Object.keys(own).find((k) => k.startsWith("__reactProps$"))!;
    own[key].onChange({ target: { value: text } });
  });

function project(id: number, name: string, over: Partial<DbProject> = {}): DbProject {
  return {
    id, name, subject_id: null, subject_code: null, brief: null, status: "active", starts_at: null, due_at: null,
    columns: DEFAULT_COLUMNS.map((c) => ({ ...c })), tags: [], event_id: null, position: id, source: "manual",
    created_at: "2026-10-01 00:00:00", updated_at: "2026-10-01 00:00:00", ...over,
  };
}

function row(over: Partial<DbProjectTask> = {}): DbProjectTask {
  const id = over.id ?? 1;
  return {
    id, project_id: 12, parent_id: null, title: `Task ${id}`, body: null, column_id: "todo", position: id,
    starts_at: null, due_at: null, estimate_minutes: null, done_at: null, tag_ids: [], source: "manual",
    created_at: "2026-10-01 00:00:00", updated_at: "2026-10-01 00:00:00", ...over,
  };
}

const QUANTUM = project(12, "Exam revision", { subject_id: 1, subject_code: "MULT20015_2026_SM2" });
const LEARNING = project(14, "Assignment 3", { subject_id: 2, subject_code: "COMP30027_2026_SM2" });
const PROJECTS = [QUANTUM, LEARNING];
const TAGS: DbTaskTag[] = [{ id: 1, name: "Exam", color: "rose", position: 1 }];
const REGISTRY = { tags: TAGS, byId: new Map(TAGS.map((t) => [t.id, t])) };

type Calls = { moves: string[]; refiles: (number | null)[]; patches: object[] };
function Properties({ layout, task, project: p, calls }: {
  layout: "pills" | "column";
  task: DbProjectTask;
  project: DbProject | null;
  calls: Calls;
}) {
  const { TaskProperties } = props;
  return (
    <TaskProperties
      layout={layout}
      task={task}
      project={p}
      projects={PROJECTS}
      tags={REGISTRY}
      onMove={(id) => calls.moves.push(id)}
      onRefile={(id) => calls.refiles.push(id)}
      onPatch={(patch) => calls.patches.push(patch)}
    />
  );
}
const noCalls = (): Calls => ({ moves: [], refiles: [], patches: [] });

describe("TaskProperties", () => {
  for (const layout of ["column", "pills"] as const) {
    test(`${layout}: every property is a button opening its picker`, async () => {
      const calls = noCalls();
      await render(<Properties layout={layout} task={row({ tag_ids: [1] })} project={QUANTUM} calls={calls} />);
      for (const name of ["Status: Todo", "Project: Exam revision", "Due date: not set", "Start date: not set", "Estimate: not set"]) {
        expect(button(name)?.disabled).toBe(false);
      }
      expect(host.textContent).toContain("Set due");
      expect(host.textContent).toContain("Exam");

      await open("Status");
      expect(options()).toEqual(["Planning1", "Todo2", "In progress3", "Done4"]);
      await press("3");
      expect(calls.moves).toEqual(["doing"]);

      await open("Project");
      expect(options()).toContain("Assignment 3");
      await press("Escape");
      await open("Due date");
      expect(field()?.placeholder).toBe("Set due date…");
      await press("Escape");
      await open("Start date");
      expect(field()?.placeholder).toBe("Set start date…");
    });
  }

  test("the column labels each row; the pill row does not", async () => {
    await render(<Properties layout="column" task={row()} project={QUANTUM} calls={noCalls()} />);
    expect(button("Status")?.textContent).toBe("StatusTodo");
    expect(host.textContent).toContain("Properties");
    await render(<Properties layout="pills" task={row()} project={QUANTUM} calls={noCalls()} />);
    expect(button("Status")?.textContent).toBe("Todo");
  });

  test("a sub-task's project is read-only", async () => {
    const calls = noCalls();
    await render(<Properties layout="column" task={row({ id: 5, parent_id: 4 })} project={QUANTUM} calls={calls} />);
    const project = button("Project: Exam revision")!;
    expect(project.disabled).toBe(true);
    await fire(project, "click");
    expect(field()).toBeNull();
  });

  test("the subject is read-only and follows the project", async () => {
    await render(<Properties layout="column" task={row()} project={QUANTUM} calls={noCalls()} />);
    expect(button("Subject")?.disabled).toBe(true);
    expect(button("Subject")?.textContent).toContain("MULT20015");
    await render(<Properties layout="column" task={row({ project_id: 14 })} project={LEARNING} calls={noCalls()} />);
    expect(button("Subject")?.textContent).toContain("COMP30027");
  });

  test("an unfiled task has no subject: a dash in the column, nothing in the pill row", async () => {
    const unfiled = row({ project_id: null });
    await render(<Properties layout="column" task={unfiled} project={null} calls={noCalls()} />);
    expect(button("Project")?.textContent).toContain("No project");
    expect(button("Subject: none")?.textContent).toContain("—");
    await render(<Properties layout="pills" task={unfiled} project={null} calls={noCalls()} />);
    expect(button("Subject")).toBeNull();
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Add tag")).toBe(true);
    expect(button("Add tag")).toBeNull();
  });
});

describe("Subtasks", () => {
  const items = [
    row({ id: 2, parent_id: 1, title: "Build W", due_at: "2026-12-10T12:59:00.000Z" }),
    row({ id: 3, parent_id: 1, title: "Show W is unitary", column_id: "done", done_at: "2026-12-01 00:00:00" }),
    row({ id: 4, parent_id: 1, title: "Plot the spectrum", source: "agent" }),
  ];

  function List({ list, moves, adds }: { list: DbProjectTask[]; moves: [number, string][]; adds: string[] }) {
    const { Subtasks } = subtasks;
    return (
      <Subtasks
        project={QUANTUM}
        items={list}
        onMove={(item, id) => moves.push([item.id, id])}
        onDue={() => {}}
        onAdd={(title) => adds.push(title)}
      />
    );
  }

  test("rows link to each subtask, and the heading counts what is done", async () => {
    await render(<List list={items} moves={[]} adds={[]} />);
    expect(host.querySelector("h2")?.textContent).toBe("Subtasks1/3");
    const links = [...host.querySelectorAll<HTMLAnchorElement>("li a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/projects/12/tasks/2?n=Build%20W",
      "/projects/12/tasks/3?n=Show%20W%20is%20unitary",
      "/projects/12/tasks/4?n=Plot%20the%20spectrum",
    ]);
    expect(host.querySelector('[aria-label="Added by the chat agent"]')).not.toBeNull();
    expect(button("Due date: ")?.getAttribute("aria-label")).not.toContain("not set");
  });

  test("a status glyph opens that subtask's Status picker and moves it", async () => {
    const moves: [number, string][] = [];
    await render(<List list={items} moves={moves} adds={[]} />);
    await open("Status of Plot the spectrum");
    expect(options()).toEqual(["Planning1", "Todo2", "In progress3", "Done4"]);
    await press("3");
    expect(moves).toEqual([[4, "doing"]]);
  });

  test("Add subtask adds on Enter and stays open for the next", async () => {
    const adds: string[] = [];
    await render(<List list={items} moves={[]} adds={adds} />);
    const add = [...host.querySelectorAll("button")].find((b) => b.textContent === "Add subtask")!;
    await fire(add, "click");
    const input = host.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "Check part (e)");
    await fire(input, "keydown", { key: "Enter" });
    expect(adds).toEqual(["Check part (e)"]);
    expect(host.querySelector("input")).not.toBeNull();
  });

  test("with no subtasks there is only the add row", async () => {
    await render(<List list={[]} moves={[]} adds={[]} />);
    expect(host.querySelector("h2")).toBeNull();
    expect(host.querySelector("ul")).toBeNull();
    expect(host.textContent).toBe("Add subtask");
  });
});
