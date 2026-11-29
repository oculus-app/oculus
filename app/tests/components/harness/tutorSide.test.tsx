import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import type { HarnessItem, HarnessThread } from "@/lib/harness";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const stored = new Map<string, string>();
const globals = {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let Timeline: typeof import("@/components/harness/timeline/Timeline").Timeline;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let TutorSideContext: typeof import("@/components/harness/tutor/context").TutorSideContext;
let useThreadTutor: typeof import("@/components/harness/tutor/useThreadTutor").useThreadTutor;
let useSideWindows: typeof import("@/components/harness/tutor/side/useSideWindows").useSideWindows;
let useSideStore: typeof import("@/stores/chat/sideStore").useSideStore;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let itemsFor: typeof import("@/stores/chat/harnessStore").itemsFor;
let mocks: { mockRestore(): void }[] = [];

let root: Root;
let host: HTMLDivElement;
let said: string[];

const THREAD = 47;
const thread = { id: THREAD, provider: "claude", model: "sonnet" } as HarnessThread;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    MutationObserver: noopObserver,
    IntersectionObserver: noopObserver,
    ResizeObserver: noopObserver,
  });
  // linkedom lays nothing out: give the pane a size.
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 700 });
  mocks = [
    // A failed load leaves `getDb` uncached, so later test files open their own database.
    spyOn(Database, "load").mockRejectedValue(new Error("no database in this test")),
    spyOn(console, "error").mockImplementation(() => {}),
  ];
  mockIPC((cmd) => {
    if (cmd === "harness_capabilities" || cmd === "harness_provider_models") return [];
    return null;
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ Timeline } = await import("@/components/harness/timeline/Timeline"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ TutorSideContext } = await import("@/components/harness/tutor/context"));
  ({ useThreadTutor } = await import("@/components/harness/tutor/useThreadTutor"));
  ({ useSideWindows } = await import("@/components/harness/tutor/side/useSideWindows"));
  ({ useSideStore } = await import("@/stores/chat/sideStore"));
  ({ useHarnessStore, itemsFor } = await import("@/stores/chat/harnessStore"));
});

beforeEach(() => {
  said = [];
  useSideStore.setState({ chats: {}, windows: {}, places: {} });
  useHarnessStore.setState({
    threads: [thread],
    items: { [THREAD]: [] },
    runs: { [THREAD]: {} },
    live: {},
    holds: { [THREAD]: 1 },
    queued: {},
    requests: {},
    contextDrift: {},
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  useHarnessStore.getState().removed(THREAD);
});

afterAll(() => {
  for (const mock of mocks) mock.mockRestore();
  clearMocks();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function Page() {
  const items = useHarnessStore((s) => itemsFor(THREAD, s.items));
  const fold = useThreadTutor(THREAD, items);
  const pane = useRef<HTMLDivElement>(null);
  const side = useSideWindows({
    thread,
    fold,
    ready: items.length > 0,
    paneRef: pane,
    dockRef: pane,
    aside: 0,
    tutoring: true,
    running: false,
    send: async (text) => {
      said.push(text);
      return null;
    },
  });
  return (
    <TooltipProvider>
      <div ref={pane}>
        <TutorSideContext.Provider value={side.sides}>
          <Timeline items={items} threadId={THREAD} running={false} />
        </TutorSideContext.Provider>
        {side.layer}
      </div>
    </TooltipProvider>
  );
}

const question = (id: string, stem: string) =>
  `~~~tutor-question\nid: ${id}\nkind: check\ntype: choice\n---\n${stem}\n\n- First\n- Second\n~~~`;
const result = (id: string) => `~~~tutor-result\nid: ${id}\nverdict: incorrect\npick: 1\ncorrect: 2\n---\nBecause.\n~~~`;

function item(id: number, kind: HarnessItem["kind"], content: string): HarnessItem {
  return {
    id,
    thread_id: THREAD,
    kind,
    ref_id: null,
    content,
    meta: null,
    created_at: "2026-11-28 10:00:00",
    run_id: id,
  };
}

const graded = [
  item(1, "user", "Teach me"),
  item(2, "assistant", question("q1", "Which one?")),
  item(3, "user", "A"),
  item(4, "assistant", `${result("q1")}\n\n${question("q2", "And now?")}`),
];

/** The thread's rows as the page then draws them. */
async function show(items: HarnessItem[]) {
  await act(async () => {
    useHarnessStore.setState({ items: { [THREAD]: items } });
    if (!host.firstChild) root.render(<Page />);
  });
}
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const buttons = (label: string) =>
  Array.from(host.querySelectorAll("button")).filter((b) =>
    (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(label),
  );
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
const dialog = () => host.querySelector('[role="dialog"]');

describe("a finished question's side window", () => {
  test("only a finished card has a ?, which opens its window and closes it", async () => {
    await show(graded);
    expect(buttons("Ask about")).toHaveLength(1);
    expect(dialog()).toBeNull();
    await click(buttons("Ask about Which one?")[0]);
    expect(dialog()?.getAttribute("aria-label")).toBe("Side question: Which one?");
    expect(dialog()?.textContent).toContain("Which one?");
    expect(dialog()?.textContent).toContain("“And now?” is still open, so it won't give that answer.");
    expect(dialog()?.textContent).toContain("sonnet · each send is a model call");
    await click(buttons("Ask about Which one?")[0]);
    await wait(150);
    expect(dialog()).toBeNull();
  });

  test("a window reopens where it was left, over another if that is where", async () => {
    const left = { x: 40, y: 90, w: 300, h: 250 };
    useSideStore.setState({ places: { [THREAD]: { "2:0": left } } });
    await show(graded);
    await click(buttons("Ask about Which one?")[0]);
    expect(useSideStore.getState().windows[THREAD]?.map((w) => w.box)).toEqual([left]);
  });

  test("the ? counts what was asked", async () => {
    useSideStore.setState({
      chats: {
        [`${THREAD}:2:q1`]: {
          messages: [
            { id: 1, role: "student", text: "why?" },
            { id: 2, role: "window", text: "Because of **this**." },
          ],
          draft: "",
          busy: false,
          stopped: false,
          error: null,
        },
      },
    });
    await show(graded);
    expect(buttons("Ask about Which one?, 1 asked")[0].textContent).toBe("1");
    await click(buttons("Ask about Which one?")[0]);
    expect(dialog()?.querySelector("strong")?.textContent).toBe("this");
  });

  test("withdrawing asks first, sends the main chat a message and collapses the card", async () => {
    await show(graded);
    await click(buttons("Ask about Which one?")[0]);
    await click(buttons("Question is faulty")[0]);
    expect(dialog()?.textContent).toContain("Withdraw this question? Its result is removed and the main chat asks a new question.");
    // The confirm stands in for the box, so it fits a window at its least height.
    expect(dialog()?.querySelector("textarea")).toBeNull();
    expect(said).toEqual([]);
    await click(buttons("Withdraw")[0]);
    expect(said).toEqual(["Q1 is faulty. Withdraw it and ask a replacement."]);
    await show([...graded, item(5, "user", said[0])]);
    expect(host.textContent).toContain("“Which one?” withdrawn as faulty. Its result no longer counts.");
    // The student reads their own message by the question's words, with no id.
    expect(host.textContent).toContain("“Which one?” is faulty. Withdraw it and ask a replacement.");
    expect(host.textContent).not.toContain("Q1");
    expect(dialog()?.textContent).toContain("Withdrawn. The main chat will ask a new question.");
    expect(buttons("Question is faulty")).toHaveLength(0);
    expect(buttons("Ask about Which one?")).toHaveLength(1);
  });

  test("a waiting withdrawal collapses the card before it is sent", async () => {
    await show(graded);
    await act(async () => {
      useHarnessStore.setState({
        queued: { [THREAD]: [{ id: "9", text: "Q1 is faulty. Withdraw it and ask a replacement.", held: false }] },
      });
    });
    expect(host.textContent).toContain("“Which one?” withdrawn as faulty.");
    await act(async () => {
      useHarnessStore.setState({ queued: {} });
    });
    expect(host.textContent).not.toContain("withdrawn as faulty");
  });

  test("a pinned window stays while its chat's rows are still loading", async () => {
    const win = { since: "2:0", question: "q1", box: { x: 10, y: 60, w: 360, h: 400 }, pinned: true, z: 1 };
    useSideStore.setState({ windows: { [THREAD]: [win] } });
    // A row of the running turn arrives ahead of the history.
    await show([item(9, "assistant", "Working on it.")]);
    await wait(150);
    expect(useSideStore.getState().windows[THREAD]).toHaveLength(1);
    expect(dialog()).toBeNull();
    await show(graded);
    expect(dialog()?.getAttribute("aria-label")).toBe("Side question: Which one?");
  });

  test("a rewind that takes its question closes the window", async () => {
    await show(graded);
    await click(buttons("Ask about Which one?")[0]);
    await show(graded.slice(0, 2));
    await wait(150);
    expect(dialog()).toBeNull();
  });
});
