import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { HarnessItem, HarnessRun, HarnessThread, SendOptions, TutorMode, TutorPause } from "@/lib/harness";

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
  HTMLFormElement: dom.window.HTMLFormElement,
  // Radix's select draws its closed list into one.
  DocumentFragment: function () {
    return dom.window.document.createDocumentFragment();
  },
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
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let Composer: typeof import("@/components/harness/composer/Composer").Composer;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let itemsFor: typeof import("@/stores/chat/harnessStore").itemsFor;
let useDraftStore: typeof import("@/stores/chat/draftStore").useDraftStore;
let dbLoad: { mockRestore(): void } | undefined;

let root: Root;
let host: HTMLDivElement;
let sent: [string, SendOptions | undefined][];
let toggles: unknown[];
let toggled: { mockRestore(): void } | undefined;

const THREAD = 73;
const KEY = `thread:${THREAD}`;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
    getSelection: () => null,
    MutationObserver: noopObserver,
    IntersectionObserver: noopObserver,
    ResizeObserver: noopObserver,
  });
  dbLoad = spyOn(Database, "load").mockRejectedValue(new Error("no database in this test"));
  mockIPC((cmd) => {
    if (cmd === "harness_capabilities") return [];
    if (cmd === "harness_provider_models") return [];
    if (cmd === "harness_skills") return [];
    if (cmd === "harness_sign_in_status") return { provider: "claude", signedIn: true, account: null };
    return null;
  });
  Object.assign(dom.window.HTMLTextAreaElement.prototype, { setSelectionRange() {} });
  // Other test files replace `invoke` for the whole run, so the command is spied.
  toggled = spyOn(await import("@/lib/harness/commands"), "harnessSetTutorPaused").mockImplementation(async (id, paused) => {
    toggles.push([id, paused]);
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ Composer } = await import("@/components/harness/composer/Composer"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useHarnessStore, itemsFor } = await import("@/stores/chat/harnessStore"));
  ({ useDraftStore } = await import("@/stores/chat/draftStore"));
});

beforeEach(() => {
  sent = [];
  toggles = [];
  useDraftStore.setState({ tutorPicks: {}, drafts: {}, codeLanguages: {} });
  useHarnessStore.getState().flushLive();
  useHarnessStore.getState().removed(THREAD);
  useHarnessStore.setState({
    threads: [],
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
  useDraftStore.setState({ tutorPicks: {}, drafts: {}, codeLanguages: {} });
});

afterAll(() => {
  dbLoad?.mockRestore();
  toggled?.mockRestore();
  clearMocks();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const noop = () => {};

function Page({ restore, running }: { restore?: string; running: boolean }) {
  return (
    <TooltipProvider>
      <div data-box>
        <Composer
          draftKey={KEY}
          threadId={THREAD}
          provider="claude"
          model="opus"
          reasoning="high"
          subjects={[]}
          subjectId={null}
          running={running}
          usage={null}
          rateLimits={[]}
          restore={restore ? { text: restore, n: 1 } : null}
          onProvider={noop}
          onModel={noop}
          onReasoning={noop}
          onSend={(message, _mode, extra) => {
            sent.push([message, extra]);
          }}
          onStop={noop}
          tutorDock
        />
      </div>
    </TooltipProvider>
  );
}

const session = (stage: string, mode = "learn") => `~~~tutor-session\nmode: ${mode}\nstage: ${stage}\n---\n~~~`;
const question = (type: string) =>
  `~~~tutor-question\nid: q1\nkind: probe\ntype: ${type}\n---\nWhat is the limit?${type === "choice" ? "\n\n- 1\n- 2" : ""}\n~~~`;
const item = (id: number, kind: HarnessItem["kind"], run: number, content: string): HarnessItem => ({
  id,
  thread_id: THREAD,
  kind,
  ref_id: null,
  content,
  meta: null,
  created_at: "2026-11-28 10:00:00",
  run_id: run,
});
const run = (id: number): HarnessRun => ({ id, status: "completed", delivery: "delivered", answer_item_id: null, started_ms: 0, ended_ms: null });

async function show({
  paused = null as TutorPause | null,
  mode = "learn" as TutorMode,
  stage = "teach",
  asked = "",
  running = false,
  restore = undefined as string | undefined,
} = {}) {
  // The store is read by a box already on screen, so it changes inside `act`.
  await act(async () => {
    useHarnessStore.setState({
      threads: [{ id: THREAD, tutor_mode: mode, tutor_paused: paused } as HarnessThread],
      items: { [THREAD]: [item(1, "user", 1, "Teach me"), item(2, "assistant", 1, `${session(stage)}\n\nA lesson.\n\n${asked}`)] },
      runs: { [THREAD]: { 1: run(1) } },
    });
    root.render(<Page running={running} restore={restore} />);
  });
}

const box = () => host.querySelector("[data-box]")!;
const button = (label: string) =>
  Array.from(box().querySelectorAll("button")).find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
const disabled = (label: string) => button(label)!.hasAttribute("disabled");

describe("the pause bar", () => {
  test("offers Pause to ask while a session runs, and saves the press without sending", async () => {
    await show();
    expect(disabled("Send message")).toBe(true);
    await click(button("Pause to ask")!);
    expect(toggles).toEqual([[THREAD, true]]);
    expect(sent).toEqual([]);
  });

  test("is not offered in Chat or once the session has ended", async () => {
    await show({ mode: "chat" });
    expect(button("Pause to ask")).toBeUndefined();
    await show({ stage: "ended" });
    expect(button("Pause to ask")).toBeUndefined();
  });

  test("lets an empty box ask at once, and takes the pause off, until it is told", async () => {
    await show({ paused: "new" });
    await click(button("Paused")!);
    expect(toggles).toEqual([[THREAD, false]]);
    expect(disabled("Pause to ask")).toBe(false);
    await click(button("Pause to ask")!);
    expect(sent).toEqual([["Pause to ask", undefined]]);
  });

  test("once told, keeps only Continue, which lifts the pause with its send", async () => {
    await show({ paused: "told" });
    expect(button("Paused")).toBeUndefined();
    expect(box().textContent).toContain("Paused");
    expect(disabled("Send message")).toBe(true);
    await click(button("Continue lesson")!);
    expect(sent).toEqual([["Continue lesson", { liftPause: true }]]);
  });

  test("names Practice's Continue", async () => {
    await show({ paused: "told", mode: "practice" });
    await click(button("Continue practice")!);
    expect(sent).toEqual([["Continue practice", { liftPause: true }]]);
  });

  test("sends no empty message during a run", async () => {
    await show({ paused: "new", running: true });
    expect(button("Pause to ask")).toBeUndefined();
    expect(disabled("Continue lesson")).toBe(true);
  });

  test("lets an empty written answer ask, and a picked option answer", async () => {
    await show({ paused: "new", asked: question("short") });
    expect(box().textContent).not.toContain("Set how sure you are");
    await click(button("Pause to ask")!);
    expect(sent).toEqual([["Pause to ask", undefined]]);
    await act(async () => root.unmount());
    root = createRoot(host);
    sent = [];
    await show({ paused: "new", asked: question("choice") });
    await act(async () => {
      useDraftStore.getState().setTutorPick(KEY, { id: "q1", question: "2:1", pick: 1, sure: null, open: true });
    });
    expect(button("Pause to ask")).toBeUndefined();
    await click(button("Send answer")!);
    expect(sent.map(([message]) => message)).toEqual(['Answer to q1: option 1, "1"\nHow sure: 50']);
  });

  test("lifts a pause an ended session left, with the next message", async () => {
    useDraftStore.setState({ drafts: { [KEY]: "Thanks" } });
    await show({ paused: "told", stage: "ended" });
    expect(button("Continue lesson")).toBeUndefined();
    await click(button("Send message")!);
    expect(sent[0]?.[0]).toBe("Thanks");
    expect(sent[0]?.[1]?.liftPause).toBe(true);
  });

  test("takes no pause message back into the box", async () => {
    await show({ paused: null, restore: "Pause to ask" });
    expect(useDraftStore.getState().drafts[KEY] ?? "").toBe("");
  });
});
