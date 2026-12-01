import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { shimEditorDom } from "./editorDom";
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
let TutorActionsContext: typeof import("@/components/harness/tutor/context").TutorActionsContext;
let useThreadTutor: typeof import("@/components/harness/tutor/useThreadTutor").useThreadTutor;
let useSideWindows: typeof import("@/components/harness/tutor/side/useSideWindows").useSideWindows;
let useSideStore: typeof import("@/stores/chat/sideStore").useSideStore;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let itemsFor: typeof import("@/stores/chat/harnessStore").itemsFor;
let mocks: { mockRestore(): void }[] = [];

let root: Root;
let host: HTMLDivElement;
let said: string[];
/** Why the chat refuses a withdrawal, null where it takes it. */
let refuses: string | null;
/** The chat is in Chat mode, where no question is withdrawn. */
let inChat: boolean;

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
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  // linkedom keeps no selection: a window's box takes focus without a caret.
  Object.assign(dom.window, { getSelection: () => null });
  shimEditorDom(dom as never);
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
  ({ TutorSideContext, TutorActionsContext } = await import("@/components/harness/tutor/context"));
  ({ useThreadTutor } = await import("@/components/harness/tutor/useThreadTutor"));
  ({ useSideWindows } = await import("@/components/harness/tutor/side/useSideWindows"));
  ({ useSideStore } = await import("@/stores/chat/sideStore"));
  ({ useHarnessStore, itemsFor } = await import("@/stores/chat/harnessStore"));
});

beforeEach(() => {
  said = [];
  refuses = null;
  inChat = false;
  useSideStore.setState({ chats: {}, windows: {}, places: {}, selections: {} });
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

/** What a card's buttons do on the Chat page; only the withdrawal is used here. */
const actions = () =>
  ({
    live: true,
    chat: inChat,
    locked: false,
    paused: false,
    starting: false,
    refused: null,
    start() {},
    change() {},
    backToChat() {},
    practiceHere() {},
    practiceNew() {},
    withdraw: async (id: string) => {
      if (!refuses) said.push(`Q${id.slice(1)} is faulty. Withdraw it and ask a replacement.`);
      return refuses;
    },
  }) satisfies import("@/components/harness/tutor/context").TutorActions;

function Page({ running = false }: { running?: boolean }) {
  const items = useHarnessStore((s) => itemsFor(THREAD, s.items));
  const fold = useThreadTutor(THREAD, items);
  const pane = useRef<HTMLDivElement>(null);
  const side = useSideWindows({ thread, fold, ready: items.length > 0, paneRef: pane, dockRef: pane, aside: 0 });
  return (
    <TooltipProvider>
      <div ref={pane}>
        <TutorActionsContext.Provider value={actions()}>
          <TutorSideContext.Provider value={side.sides}>
            <Timeline
              items={items}
              threadId={THREAD}
              running={running}
              questions={{ edit() {}, retry() {}, rewind() {}, followUp: async () => {} }}
            />
          </TutorSideContext.Provider>
        </TutorActionsContext.Provider>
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
async function show(items: HarnessItem[], running = false) {
  await act(async () => {
    useHarnessStore.setState({ items: { [THREAD]: items } });
    root.render(<Page running={running} />);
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
/** A finished card's overflow, and the menu it opens in the popover's portal. */
const overflow = () => [...host.querySelectorAll<HTMLElement>("[data-card-more]")];
const menu = () => document.querySelector('[data-slot="popover-content"]');
const inMenu = (label: string) =>
  [...(menu()?.querySelectorAll("button") ?? [])].find((b) => (b.textContent ?? "").startsWith(label))!;

describe("a finished question's side window", () => {
  test("only a finished card has a ?, which opens its window and closes it", async () => {
    await show(graded);
    expect(buttons("Ask about")).toHaveLength(1);
    expect(dialog()).toBeNull();
    await click(buttons("Ask about Which one?")[0]);
    expect(dialog()?.getAttribute("aria-label")).toBe("Side question: Which one?");
    expect(dialog()?.textContent).toContain("Which one?");
    expect(dialog()?.textContent).toContain("Won't answer “And now?” yet.");
    // Its foot is the ask bar alone: the model is named in its settings.
    expect(dialog()?.querySelector('[role="textbox"]')).not.toBeNull();
    expect(dialog()?.querySelector('button[aria-label^="Settings"]')).not.toBeNull();
    expect(dialog()?.textContent).not.toContain("Faulty question");
    expect(dialog()?.querySelector('button[aria-label="More"]')).toBeNull();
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

  test("a window's turns run on the model it picked, and on the chat's until it picks", async () => {
    const asked: unknown[] = [];
    const commands = await import("@/lib/harness/commands");
    const ask = spyOn(commands, "harnessSideAsk").mockImplementation(async (...args) => {
      asked.push(args[3]);
      return true;
    });
    mocks.push(ask);
    const { createSideStore } = await import("@/stores/chat/sideStore");
    const store = createSideStore({ read: async () => [], ask: commands.harnessSideAsk, stop: async () => {} });
    const chat = { threadId: THREAD, anchor: 2, question: "q1" };
    const context = {} as Parameters<ReturnType<typeof store.getState>["ask"]>[1];
    await store.getState().ask(chat, context, "why?");
    store.getState().select(chat, { provider: "codex", model: "gpt-6.2-sol", effort: "high" });
    await store.getState().ask(chat, context, "and now?");
    // Another question's window keeps the chat's.
    await store.getState().ask({ ...chat, anchor: 4, question: "q2" }, context, "why?");
    expect(asked).toEqual([null, { provider: "codex", model: "gpt-6.2-sol", effort: "high" }, null]);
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

describe("withdrawing a question from its card", () => {
  test("a finished card has the overflow after its ?, an open one has none", async () => {
    await show(graded);
    expect(overflow()).toHaveLength(1);
    const foot = overflow()[0].parentElement!;
    expect([...foot.querySelectorAll("button[aria-label]")].map((b) => b.getAttribute("aria-label")).slice(-2)).toEqual([
      "Ask about Which one?",
      "More",
    ]);
    expect(host.querySelector('[data-tutor-card="q2"] [data-card-more]')).toBeNull();
    expect(dialog()).toBeNull();
  });

  test("it asks first, sends the chat the withdrawal and collapses the card, with no side window open", async () => {
    await show(graded);
    await click(overflow()[0]);
    expect(menu()?.textContent).toContain("This question is wrong…");
    expect(menu()?.textContent).toContain("Have the tutor replace it. Its result won't count.");
    await click(inMenu("This question is wrong"));
    expect(menu()?.textContent).toContain(
      "Replace this question? Its result won't count, and the tutor asks another in the chat.",
    );
    expect(said).toEqual([]);
    await click(inMenu("Replace it"));
    expect(said).toEqual(["Q1 is faulty. Withdraw it and ask a replacement."]);
    expect(menu()).toBeNull();
    expect(dialog()).toBeNull();
    await show([...graded, item(5, "user", said[0])]);
    expect(host.textContent).toContain("“Which one?” withdrawn — not counted.");
    // The student reads their own message by the question's words, with no id.
    expect(host.textContent).toContain("Replace faulty question: “Which one?”");
    expect(host.textContent).not.toContain("Q1");
    // A withdrawn question cannot be withdrawn again; its ? stays.
    expect(overflow()).toHaveLength(0);
    expect(buttons("Ask about Which one?")).toHaveLength(1);
  });

  test("Keep it sends nothing and closes the menu", async () => {
    await show(graded);
    await click(overflow()[0]);
    await click(inMenu("This question is wrong"));
    await click(inMenu("Keep it"));
    expect(menu()).toBeNull();
    expect(said).toEqual([]);
    // Opened again, it starts from the item, not the question.
    await click(overflow()[0]);
    expect(menu()?.textContent).toContain("This question is wrong…");
  });

  test("while a reply is arriving it says the replacement waits for it", async () => {
    await show(graded, true);
    await click(overflow()[0]);
    await click(inMenu("This question is wrong"));
    expect(menu()?.textContent).toContain("Replace this question after this reply?");
  });

  test("a refusal stays in the menu, which stays open", async () => {
    refuses = "the chat is gone";
    await show(graded);
    await click(overflow()[0]);
    await click(inMenu("This question is wrong"));
    await click(inMenu("Replace it"));
    expect(menu()?.querySelector('[role="alert"]')?.textContent).toBe("Could not replace it: the chat is gone");
    expect(said).toEqual([]);
  });

  test("a chat back in Chat mode offers no overflow, and the side window none either", async () => {
    inChat = true;
    await show(graded);
    expect(overflow()).toHaveLength(0);
    await click(buttons("Ask about Which one?")[0]);
    expect(dialog()?.querySelector('button[aria-label="More"]')).toBeNull();
  });

  test("the window of a withdrawn question says so", async () => {
    await show([...graded, item(5, "user", "Q1 is faulty. Withdraw it and ask a replacement.")]);
    await click(buttons("Ask about Which one?")[0]);
    expect(dialog()?.textContent).toContain("Withdrawn. Replacing in main chat.");
  });

  test("a waiting withdrawal collapses the card before it is sent", async () => {
    await show(graded);
    await act(async () => {
      useHarnessStore.setState({
        queued: { [THREAD]: [{ id: "9", text: "Q1 is faulty. Withdraw it and ask a replacement.", held: false }] },
      });
    });
    expect(host.textContent).toContain("“Which one?” withdrawn — not counted.");
    await act(async () => {
      useHarnessStore.setState({ queued: {} });
    });
    expect(host.textContent).not.toContain("withdrawn — not counted");
  });
});
