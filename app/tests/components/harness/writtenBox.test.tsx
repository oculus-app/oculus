import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { HarnessItem, HarnessRun, HarnessThread, TutorMode } from "@/lib/harness";
import { writeCode } from "@/lib/harness/codeDraft";
import { isMac } from "@/lib/platform";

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
let Timeline: typeof import("@/components/harness/timeline/Timeline").Timeline;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let itemsFor: typeof import("@/stores/chat/harnessStore").itemsFor;
let useDraftStore: typeof import("@/stores/chat/draftStore").useDraftStore;
let dbLoad: { mockRestore(): void } | undefined;

let root: Root;
let host: HTMLDivElement;
let sent: string[];

const THREAD = 71;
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
  ({ createRoot } = await import("react-dom/client"));
  ({ Composer } = await import("@/components/harness/composer/Composer"));
  ({ Timeline } = await import("@/components/harness/timeline/Timeline"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useHarnessStore, itemsFor } = await import("@/stores/chat/harnessStore"));
  ({ useDraftStore } = await import("@/stores/chat/draftStore"));
});

beforeEach(() => {
  sent = [];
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
  clearMocks();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const noop = () => {};

function Page({ restore }: { restore?: string }) {
  const items = useHarnessStore((s) => itemsFor(THREAD, s.items));
  return (
    <TooltipProvider>
      <Timeline items={items} threadId={THREAD} running={false} />
      <div data-box>
        <Composer
          draftKey={KEY}
          threadId={THREAD}
          provider="claude"
          model="opus"
          reasoning="high"
          subjects={[]}
          subjectId={null}
          running={false}
          usage={null}
          rateLimits={[]}
          restore={restore ? { text: restore, n: 1 } : null}
          onProvider={noop}
          onModel={noop}
          onReasoning={noop}
          onSend={(message) => {
            sent.push(message);
          }}
          onStop={noop}
          tutorDock
        />
      </div>
    </TooltipProvider>
  );
}

const question = (type: string, extra = "") =>
  `~~~tutor-question\nid: q1\nkind: probe\ntype: ${type}\n${extra}\n---\nWhat is the limit?\n~~~`;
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

async function show(asked: string | null, { mode = "learn" as TutorMode, restore = undefined as string | undefined } = {}) {
  useHarnessStore.setState({
    threads: [{ id: THREAD, tutor_mode: mode } as HarnessThread],
    items: { [THREAD]: [item(1, "user", 1, "Teach me"), item(2, "assistant", 1, `A lesson.\n\n${asked ?? ""}`)] },
    runs: { [THREAD]: { 1: run(1) } },
  });
  await act(async () => {
    root.render(<Page restore={restore} />);
  });
}

const box = () => host.querySelector("[data-box]")!;
const fields = () => Array.from(box().querySelectorAll("textarea"));
const mentionBox = () => box().querySelector('div[role="textbox"]');
const button = (label: string) =>
  Array.from(box().querySelectorAll("button")).find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
/** The element's own key handler: React, loaded without an `input` event,
 *  cannot take a dispatched keydown on a text field. */
const press = (el: Element, key: string, held: object = {}) =>
  act(async () => {
    const props = Object.entries(el).find(([k]) => k.startsWith("__reactProps"))![1] as { onKeyDown: (e: object) => void };
    const event = {
      key,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      ...held,
      nativeEvent: { isComposing: false },
      currentTarget: el,
      target: el,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    props.onKeyDown(event);
  });
/** ⌘ on macOS, Ctrl elsewhere. */
const MOD = isMac ? { metaKey: true } : { ctrlKey: true };
const pick = (change: object) =>
  act(async () => {
    useDraftStore.getState().setTutorPick(KEY, { id: "q1", question: "2:0", pick: null, sure: null, open: null, ...change });
  });

describe("the box under a written question", () => {
  test("holds one answer box, and Send waits for words", async () => {
    await show(question("short"));
    expect(fields().map((f) => f.getAttribute("aria-label"))).toEqual(["Your answer"]);
    expect(mentionBox()).toBeNull();
    expect(fields()[0].getAttribute("placeholder")).toBe("Write your answer");
    expect(button("Send answer")!.hasAttribute("disabled")).toBe(true);
    expect(box().textContent).toContain("Type your answer");
    await press(fields()[0], "Enter");
    expect(sent).toEqual([]);
  });

  test("Return sends a short answer and clears it", async () => {
    await show(question("short"));
    await pick({ sure: 60, written: ["It is 3."] });
    await press(fields()[0], "Enter");
    expect(sent).toEqual(["Answer to q1: written\nHow sure: 60\nIt is 3."]);
    expect(useDraftStore.getState().tutorPicks[KEY]?.written).toEqual([]);
  });

  test("multi-part has a box a part and sends with ⌘↩ alone", async () => {
    await show(question("multipart", "parts: a, b"));
    expect(fields().map((f) => f.getAttribute("aria-label"))).toEqual(["Part (a)", "Part (b)"]);
    expect(fields().map((f) => f.getAttribute("placeholder"))).toEqual(["Answer part (a)", "Answer part (b)"]);
    await pick({ sure: 70, written: ["Yes.", ""] });
    await press(fields()[0], "Enter");
    expect(sent).toEqual([]);
    await press(fields()[0], "Enter", MOD);
    expect(sent).toEqual(["Answer to q1: written\nHow sure: 70\nPart (a):\nYes.\n\nPart (b):"]);
  });

  test("a code answer is a code box that sends with ⌘↩", async () => {
    await show(question("code", "language: python"));
    await pick({ sure: 50, written: [writeCode("python", "x = 1")] });
    expect(fields()[0].textContent || fields()[0].value).toBe("x = 1");
    expect(button("Code language")).toBeDefined();
    await press(fields()[0], "Enter", MOD);
    expect(sent).toEqual([`Answer to q1: written\nHow sure: 50\n${writeCode("python", "x = 1")}`]);
  });

  test("three backticks and Return open a code box in the question's language", async () => {
    await show(question("code", "language: python"));
    await pick({ sure: 50, written: ["```"] });
    await press(fields()[0], "Enter");
    expect(sent).toEqual([]);
    expect(useDraftStore.getState().tutorPicks[KEY]?.written).toEqual([writeCode("python", "")]);
  });

  test("Ask is the plain box, and keeps its own words", async () => {
    await show(question("short"));
    await pick({ sure: 60, written: ["half an answer"] });
    await act(async () => useDraftStore.getState().setDraft(KEY, "What does limit mean?"));
    const sure = () => document.querySelector('[aria-label="How sure"]')!.closest("div[class*=items-center]")!;
    expect(sure().hasAttribute("inert")).toBe(false);
    await click(button("Ask")!);
    expect(fields()).toHaveLength(0);
    expect(sure().hasAttribute("inert")).toBe(true);
    expect(mentionBox()!.getAttribute("aria-placeholder")).toBe("Ask anything. @ files, / skills");
    expect(mentionBox()!.textContent).toContain("What does limit mean?");
    await press(mentionBox()!, "Enter");
    expect(sent).toEqual(["What does limit mean?"]);
    expect(useDraftStore.getState().tutorPicks[KEY]?.written).toEqual(["half an answer"]);
  });

  test("a rewound answer goes back into its boxes", async () => {
    await show(question("multipart", "parts: a, b"), { restore: "Answer to q1: written\nHow sure: 35\nPart (a):\nOne.\n\nPart (b):\nTwo." });
    expect(useDraftStore.getState().tutorPicks[KEY]).toMatchObject({ sure: 35, tab: "answer", written: ["One.", "Two."] });
    expect(useDraftStore.getState().drafts[KEY] ?? "").toBe("");
  });
});

describe("the box under a picked option", () => {
  const choice = question("choice", "").replace("What is the limit?", "What is the limit?\n\n- One\n- Two");
  const alone = 'Answer to q1: option 2, "Two"\nHow sure: 50';

  test("Send answers with an empty box, once", async () => {
    await show(choice);
    // The box says what Send would do with its words.
    expect(mentionBox()!.getAttribute("aria-placeholder")).toBe("Ask about the question, or pick an option above to answer");
    expect(button("Send message")!.hasAttribute("disabled")).toBe(true);
    await pick({ pick: 2 });
    expect(mentionBox()!.getAttribute("aria-placeholder")).toBe("Add your reasoning if you like, then send");
    expect(button("Send answer")!.hasAttribute("disabled")).toBe(false);
    await click(button("Send answer")!);
    await press(mentionBox()!, "Enter");
    expect(sent).toEqual([alone]);
  });

  test("Return answers with an empty box", async () => {
    await show(choice);
    await pick({ pick: 2 });
    await press(mentionBox()!, "Enter");
    expect(sent).toEqual([alone]);
  });

  test("a box of blank lines adds nothing", async () => {
    await act(async () => useDraftStore.getState().setDraft(KEY, " \n "));
    await show(choice);
    await pick({ pick: 2 });
    await press(mentionBox()!, "Enter");
    expect(sent).toEqual([alone]);
  });

  test("an empty code box answers with ⌘↩", async () => {
    await act(async () => useDraftStore.getState().setDraft(KEY, writeCode("r", "")));
    await show(choice);
    await pick({ pick: 2 });
    await press(fields()[0], "Enter", MOD);
    expect(sent).toEqual([alone]);
  });

  test("words in the box still go as the thinking", async () => {
    await act(async () => useDraftStore.getState().setDraft(KEY, "The bounds differ."));
    await show(choice);
    await pick({ pick: 2 });
    await press(mentionBox()!, "Enter");
    expect(sent).toEqual([`${alone}\nThe bounds differ.`]);
  });

  test("with nothing picked, an empty box sends nothing", async () => {
    await show(choice);
    await press(mentionBox()!, "Enter");
    expect(sent).toEqual([]);
  });
});

describe("the box elsewhere in a tutoring chat", () => {
  test("a code draft is a code box that sends with ⌘↩", async () => {
    await act(async () => useDraftStore.getState().setDraft(KEY, writeCode("r", "x <- 1")));
    await show(null);
    expect(fields().map((f) => f.getAttribute("aria-label"))).toEqual(["Message"]);
    await press(fields()[0], "Enter");
    expect(sent).toEqual([]);
    // Return added a line to the code instead.
    expect(useDraftStore.getState().drafts[KEY]).toContain("x <- 1");
    await act(async () => useDraftStore.getState().setDraft(KEY, writeCode("r", "x <- 1")));
    await press(fields()[0], "Enter", MOD);
    expect(sent).toEqual([writeCode("r", "x <- 1")]);
    expect(useDraftStore.getState().drafts[KEY] ?? "").toBe("");
    expect(mentionBox()).not.toBeNull();
  });

  test("an empty code box sends nothing", async () => {
    await act(async () => useDraftStore.getState().setDraft(KEY, writeCode("r", "")));
    await show(null);
    await press(fields()[0], "Enter", MOD);
    expect(sent).toEqual([]);
  });

  test("has the Text menu and an expand button", async () => {
    await show(null);
    expect(button("Text or code")).toBeDefined();
    await click(button("Expand")!);
    expect(button("Collapse")).toBeDefined();
  });

  test("Chat mode keeps the mention box and its expand button, with no Text menu", async () => {
    await show(null, { mode: "chat" });
    expect(button("Text or code")).toBeUndefined();
    expect(mentionBox()).not.toBeNull();
    await click(button("Expand")!);
    expect(button("Collapse")).toBeDefined();
  });
});

describe("a written card and its answer", () => {
  test("shows marks, Your answer folded, and the sent bubble's code", async () => {
    const answer = `Answer to q1: written\nHow sure: 40\nPart (a):\nIt is 3.\n\nPart (b):\n${writeCode("python", "x = 1")}`;
    await show(question("multipart", "parts: a, b"));
    await act(async () => {
      useHarnessStore.setState({
        items: {
          [THREAD]: [
            ...useHarnessStore.getState().items[THREAD]!,
            item(3, "user", 2, answer),
            item(4, "assistant", 2, "~~~tutor-result\nid: q1\nverdict: partly\nmarks: a 1/1, b 0/2\n---\nLoose.\n~~~"),
          ],
        },
        runs: { [THREAD]: { 1: run(1), 2: run(2) } },
      });
    });
    const card = host.querySelector('[aria-label="Warm-up question"]')!;
    expect(card.textContent).toContain("Partly correct");
    expect(card.textContent).toContain("1/3 marks");
    expect(card.textContent).toContain("(b) 0/2");
    expect(card.textContent).not.toContain("It is 3.");
    const fold = Array.from(card.querySelectorAll("button")).find((b) => b.textContent === "Your answer")!;
    await click(fold);
    expect(card.textContent).toContain("It is 3.");
    expect(card.textContent).not.toContain("Loose.");
    expect(card.querySelector("pre")?.textContent).toBe("x = 1");
    const bubble = host.querySelector('[data-msg-id="3"]')!;
    expect(bubble.textContent).not.toContain("Answer to q1");
    // A sent message is markdown, whose fence ends its text with a newline.
    expect(bubble.querySelector("pre")?.textContent?.trimEnd()).toBe("x = 1");
    expect(bubble.textContent).toContain("40% sure");
  });
});
