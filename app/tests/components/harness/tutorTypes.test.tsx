import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { QuestionActions } from "@/components/harness/timeline/types";
import type { HarnessItem, HarnessThread, TutorMode } from "@/lib/harness";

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
  // linkedom has no NodeFilter, which Radix's focus scope walks with.
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  // Radix's checkbox looks for a form around it.
  HTMLFormElement: dom.window.HTMLFormElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number,
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let Timeline: typeof import("@/components/harness/timeline/Timeline").Timeline;
let ChatSettings: typeof import("@/components/harness/composer/settings/ChatSettings").ChatSettings;
let TutorModeCards: typeof import("@/components/harness/composer/TutorModeCards").TutorModeCards;
let useTutorTypes: typeof import("@/components/harness/composer/useTutorTypes").useTutorTypes;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let useDraftStore: typeof import("@/stores/chat/draftStore").useDraftStore;
let dbLoad: { mockRestore(): void } | undefined;
let saved: { mockRestore(): void } | undefined;
let logged: { mockRestore(): void } | undefined;

let root: Root;
let host: HTMLDivElement;

const THREAD = 71;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    MutationObserver: noopObserver,
    IntersectionObserver: noopObserver,
    ResizeObserver: noopObserver,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
  });
  // A failed load leaves `getDb` uncached, so later test files open their own database.
  dbLoad = spyOn(Database, "load").mockRejectedValue(new Error("no database in this test"));
  // Other test files replace `invoke` for the whole run, so the command is spied.
  saved = spyOn(await import("@/lib/harness/commands"), "harnessSetTutorTypes").mockImplementation(async (_, types) => {
    if (refuseSave) throw refuseSave;
    did.push(types);
  });
  // linkedom lays nothing out: every box the settings menu measures is empty.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Object.assign(dom.window.Element.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [] });
  logged = spyOn(console, "error").mockImplementation(() => {});
  ({ createRoot } = await import("react-dom/client"));
  ({ Timeline } = await import("@/components/harness/timeline/Timeline"));
  ({ ChatSettings } = await import("@/components/harness/composer/settings/ChatSettings"));
  ({ TutorModeCards } = await import("@/components/harness/composer/TutorModeCards"));
  ({ useTutorTypes } = await import("@/components/harness/composer/useTutorTypes"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useHarnessStore } = await import("@/stores/chat/harnessStore"));
  ({ useDraftStore } = await import("@/stores/chat/draftStore"));
});

/** What was asked of the app, in order: saves and sends. */
let did: unknown[];
let refuseSave: string | null;

beforeEach(() => {
  did = [];
  refuseSave = null;
  mockIPC((cmd) => {
    if (cmd === "harness_capabilities" || cmd === "harness_provider_models") return [];
    if (cmd === "harness_sign_in_status") return { provider: "claude", signedIn: true, account: null };
    return null;
  });
  useDraftStore.setState({ tutorTypes: {}, lastTutorTypes: [], tutorModes: {} });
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
  clearMocks();
  useHarnessStore.getState().removed(THREAD);
  useDraftStore.setState({ tutorTypes: {}, lastTutorTypes: [] });
});

afterAll(() => {
  dbLoad?.mockRestore();
  saved?.mockRestore();
  logged?.mockRestore();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const thread = (tutor_mode: TutorMode, tutor_types: string | null = null) =>
  ({ id: THREAD, tutor_mode, tutor_types }) as HarnessThread;

function item(id: number, kind: HarnessItem["kind"], content: string): HarnessItem {
  return { id, thread_id: THREAD, kind, ref_id: null, content, meta: null, created_at: "2026-11-27 10:00:00", run_id: id };
}

const offer = item(2, "assistant", "~~~tutor-types\ntypes: choice, numeric\n---\nThese suit a calculation.\n~~~");

const questions: QuestionActions = {
  edit: () => {},
  retry: () => {},
  rewind: () => {},
  followUp: async (text) => void did.push(text),
};

async function show({
  mode = "learn" as TutorMode,
  saved = null as string | null,
  items = [offer],
  running = false,
} = {}) {
  useHarnessStore.setState({ threads: [thread(mode, saved)], items: { [THREAD]: items } });
  await act(async () => {
    root.render(
      <TooltipProvider>
        <Timeline items={items} threadId={THREAD} running={running} questions={questions} />
      </TooltipProvider>,
    );
  });
}

const card = () => host.querySelector('[aria-label="Question types"]')!;
const buttons = () => [...card().querySelectorAll("button")];
const button = (label: string) => buttons().find((b) => b.textContent === label);
const boxes = () => [...card().querySelectorAll('[role="checkbox"]')];
const ticked = () => boxes().map((b) => b.getAttribute("aria-checked") === "true");
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });

describe("the types card", () => {
  test("offers the five types with the proposal ticked", async () => {
    await show();
    expect(card().textContent).toContain("These suit a calculation.");
    expect(ticked()).toEqual([true, false, true, false, false]);
    expect(button("Use these")).toBeDefined();
    expect(button("Keep current")).toBeUndefined();
  });

  test("saves the ticked types, then sends them, once", async () => {
    await show();
    await click(boxes()[4]);
    await click(boxes()[0]);
    await click(button("Use these")!);
    expect(did).toEqual([["numeric", "code"], "Use these question types: Numeric, Code"]);
    expect(button("Use these")!.hasAttribute("disabled")).toBe(true);
  });

  test("with nothing ticked sends nothing", async () => {
    await show();
    await click(boxes()[0]);
    await click(boxes()[2]);
    expect(button("Use these")!.hasAttribute("disabled")).toBe(true);
    expect(card().textContent).toContain("Pick at least one");
  });

  test("a failed save sends nothing and says why", async () => {
    refuseSave = "the chat is gone";
    await show();
    await click(button("Use these")!);
    expect(did).toEqual([]);
    expect(card().querySelector('[role="alert"]')?.textContent).toContain("the chat is gone");
    expect(button("Use these")!.hasAttribute("disabled")).toBe(false);
  });

  test("keeps a chosen list without saving", async () => {
    await show({ saved: "code" });
    await click(button("Keep current")!);
    expect(did).toEqual(["Keep my current question types: Code"]);
  });

  test("is inert during a run", async () => {
    await show({ running: true, saved: "code" });
    expect(buttons().filter((b) => !b.hasAttribute("disabled"))).toEqual([]);
  });

  test("is read-only once answered, showing what was chosen", async () => {
    await show({ items: [offer, item(3, "user", "Use these question types: Code")] });
    expect(button("Use these")).toBeUndefined();
    expect(ticked()).toEqual([false, false, false, false, true]);
    expect(card().textContent).toContain("Using Code");
    expect(boxes().every((b) => b.hasAttribute("disabled"))).toBe(true);
  });

  test("sends nothing from a chat back in Chat", async () => {
    await show({ mode: "chat" });
    expect(button("Use these")).toBeUndefined();
  });
});

describe("question types in the chat settings", () => {
  async function control(mode: TutorMode, saved: string | null = null, chip = false) {
    useHarnessStore.setState({ threads: [thread(mode, saved)] });
    await act(async () =>
      root.render(
        <TooltipProvider>
          <ChatSettings
            threadId={THREAD}
            draftKey={`thread:${THREAD}`}
            provider="claude"
            subjectId={null}
            subjects={[]}
            unscoped={false}
            tutor
            sources
            chip={chip}
          />
        </TooltipProvider>,
      ),
    );
  }
  const trigger = () => host.querySelector<HTMLElement>("[data-chat-settings]")!;
  const row = (page: string) => document.querySelector<HTMLElement>(`[data-settings-row="${page}"]`);
  const rows = () => [...document.querySelectorAll("[data-settings-row]")].map((r) => r.getAttribute("data-settings-row"));

  test("in Chat the button is plain and the menu has no question types", async () => {
    await control("chat", "code");
    expect(trigger().getAttribute("aria-label")).toBe("Chat settings");
    expect(trigger().textContent).toBe("");
    await click(trigger());
    expect(rows()).toEqual(["mode", "sources", "permission"]);
    expect(row("mode")!.textContent).toContain("Chat");
  });

  test("while tutoring the button names the mode, unless the session chip already does", async () => {
    await control("learn");
    expect(trigger().getAttribute("aria-label")).toBe("Chat settings, Learn");
    expect(trigger().textContent).toBe("Learn");
    expect(trigger().className).toContain("text-brand");
    await control("practice", null, true);
    expect(trigger().getAttribute("aria-label")).toBe("Chat settings, Practice");
    expect(trigger().textContent).toBe("");
    expect(trigger().className).toContain("text-brand");
  });

  test.each([
    [null, "Suggested"],
    ["numeric", "Numeric"],
    ["choice,short,code", "3 types"],
  ])("the row names the chat's saved types (%s)", async (saved, label) => {
    await control("practice", saved);
    await click(trigger());
    expect(rows()).toEqual(["mode", "sources", "types", "permission"]);
    expect(row("types")!.textContent).toBe(`Question types${label}`);
  });

  test("its page ticks a type and stays open, and Back returns to the list", async () => {
    await control("learn");
    await click(trigger());
    await click(row("types")!);
    const choice = (name: string) =>
      [...document.querySelectorAll<HTMLElement>("button[aria-pressed]")].find((b) => b.textContent?.startsWith(name))!;
    expect(choice("Suggested").getAttribute("aria-pressed")).toBe("true");
    await click(choice("Numeric"));
    expect(did).toEqual([["numeric"]]);
    expect(choice("Numeric")).toBeDefined();
    await click(document.querySelector("[data-page-back]")!);
    expect(rows()).toContain("types");
  });

  let hook: ReturnType<typeof useTutorTypes>;
  function Hook({ id }: { id: number | null }) {
    hook = useTutorTypes(id, "new:chat:a");
    return null;
  }

  test("a new chat's pick is its own and the next one's", async () => {
    useDraftStore.setState({ lastTutorTypes: ["short"] });
    await act(async () => root.render(<Hook id={null} />));
    expect(hook.types).toEqual(["short"]);
    await act(async () => hook.pick([]));
    expect(useDraftStore.getState().tutorTypes["new:chat:a"]).toEqual([]);
    expect(useDraftStore.getState().lastTutorTypes).toEqual([]);
    expect(did).toEqual([]);
  });

  test("an open chat's pick is saved on it, and is the next new chat's", async () => {
    useHarnessStore.setState({ threads: [thread("learn")] });
    await act(async () => root.render(<Hook id={THREAD} />));
    await act(async () => hook.pick(["code"]));
    expect(did).toEqual([["code"]]);
    expect(useDraftStore.getState().lastTutorTypes).toEqual(["code"]);
    await act(async () => hook.pick([]));
    expect(did).toEqual([["code"], []]);
  });

  test("a refused pick is not remembered", async () => {
    refuseSave = "no";
    useHarnessStore.setState({ threads: [thread("learn")] });
    await act(async () => root.render(<Hook id={THREAD} />));
    await act(async () => hook.pick(["code"]));
    expect(hook.refused).toBe("no");
    expect(useDraftStore.getState().lastTutorTypes).toEqual([]);
  });
});

describe("a new chat's mode", () => {
  const KEY = "new:chat:a";
  async function fresh() {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <TutorModeCards draftKey={KEY} />
          <ChatSettings
            threadId={null}
            draftKey={KEY}
            provider="claude"
            subjectId={null}
            subjects={[]}
            unscoped
            tutor
            sources
            chip={false}
          />
        </TooltipProvider>,
      ),
    );
  }
  const card = (mode: TutorMode) => host.querySelector<HTMLElement>(`[role="radio"][data-tutor-mode="${mode}"]`)!;
  const onCard = () => host.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-tutor-mode");
  const trigger = () => host.querySelector<HTMLElement>("[data-chat-settings]")!;
  const row = () => document.querySelector<HTMLElement>('[data-settings-row="mode"]')!;
  const choice = (name: string) =>
    [...document.querySelectorAll<HTMLElement>("button[aria-pressed]")].find((b) => b.textContent?.startsWith(name))!;

  test("offers the three modes as cards, Chat chosen", async () => {
    await fresh();
    const cards = [...host.querySelectorAll('[role="radio"]')];
    expect(cards.map((c) => c.getAttribute("data-tutor-mode"))).toEqual(["chat", "learn", "practice"]);
    expect(onCard()).toBe("chat");
    expect(trigger().textContent).toBe("");
  });

  test("a card pick and the settings menu agree", async () => {
    await fresh();
    await click(card("learn"));
    expect(onCard()).toBe("learn");
    expect(useDraftStore.getState().tutorModes[KEY]).toBe("learn");
    expect(trigger().getAttribute("aria-label")).toBe("Chat settings, Learn");
    expect(trigger().textContent).toBe("Learn");
    await click(trigger());
    expect(row().textContent).toBe("ModeLearn");
    await click(row());
    expect(choice("Learn").getAttribute("aria-pressed")).toBe("true");

    await click(choice("Practice"));
    expect(onCard()).toBe("practice");
    expect(useDraftStore.getState().tutorModes[KEY]).toBe("practice");
    expect(trigger().textContent).toBe("Practice");
  });
});
