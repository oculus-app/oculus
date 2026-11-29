import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import type { HarnessItem, HarnessRun, HarnessThread, TutorMode } from "@/lib/harness";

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
  // Radix's slider looks for a form around it.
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
let AnswerPanel: typeof import("@/components/harness/tutor/AnswerPanel").AnswerPanel;
let useTutorAnswer: typeof import("@/components/harness/composer/useTutorAnswer").useTutorAnswer;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let itemsFor: typeof import("@/stores/chat/harnessStore").itemsFor;
let useDraftStore: typeof import("@/stores/chat/draftStore").useDraftStore;
let dbLoad: { mockRestore(): void } | undefined;

let root: Root;
let host: HTMLDivElement;

const THREAD = 57;
const KEY = `thread:${THREAD}`;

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
  mockIPC((cmd) => {
    if (cmd === "harness_capabilities") return [];
    if (cmd === "harness_provider_models") return [];
    if (cmd === "harness_sign_in_status") return { provider: "claude", signedIn: true, account: null };
    return null;
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ Timeline } = await import("@/components/harness/timeline/Timeline"));
  ({ AnswerPanel } = await import("@/components/harness/tutor/AnswerPanel"));
  ({ useTutorAnswer } = await import("@/components/harness/composer/useTutorAnswer"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useHarnessStore, itemsFor } = await import("@/stores/chat/harnessStore"));
  ({ useDraftStore } = await import("@/stores/chat/draftStore"));
});

let sent: string[];
let refuse: string | null;
let flow: TutorAnswerFlow | null;

beforeEach(() => {
  sent = [];
  refuse = null;
  flow = null;
  useDraftStore.setState({ tutorPicks: {} });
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
  useDraftStore.setState({ tutorPicks: {} });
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

/** The Chat page's two halves: the timeline, and the panel over the box. */
function Page() {
  const items = useHarnessStore((s) => itemsFor(THREAD, s.items));
  const running = useHarnessStore((s) => s.live[THREAD]?.running ?? false);
  flow = useTutorAnswer({
    enabled: true,
    threadId: THREAD,
    draftKey: KEY,
    running,
    held: null,
    pasted: false,
    onSend: (message) => {
      sent.push(message);
      return Promise.resolve(refuse);
    },
  });
  return (
    <TooltipProvider>
      <Timeline items={items} threadId={THREAD} running={running} docked />
      <div data-dock>{flow && <AnswerPanel flow={flow} />}</div>
    </TooltipProvider>
  );
}

const question = (id: string, kind: string) =>
  `~~~tutor-question\nid: ${id}\nkind: ${kind}\ntype: choice\n---\nWhat is the limit?\n\n- Nothing follows\n- It is zero\n- It is three\n~~~`;

function item(id: number, kind: HarnessItem["kind"], run: number, content: string): HarnessItem {
  return { id, thread_id: THREAD, kind, ref_id: null, content, meta: null, created_at: "2026-11-27 10:00:00", run_id: run };
}

const run = (id: number, answer: number): HarnessRun => ({
  id,
  status: "completed",
  delivery: "delivered",
  answer_item_id: answer,
  started_ms: 0,
  ended_ms: null,
});

const thread = (tutor_mode: TutorMode) => ({ id: THREAD, tutor_mode }) as HarnessThread;

async function show(kind: string, { mode = "learn" as TutorMode } = {}) {
  useHarnessStore.setState({
    threads: [thread(mode)],
    items: { [THREAD]: [item(1, "user", 1, "Teach me limits"), item(2, "assistant", 1, `A lesson.\n\n${question("q1", kind)}`)] },
    runs: { [THREAD]: { 1: run(1, 2) } },
  });
  await act(async () => {
    root.render(<Page />);
  });
}

const dock = () => host.querySelector("[data-dock]")!;
const button = (label: string) => Array.from(dock().querySelectorAll("button")).find((b) => b.textContent === label);
const options = () => Array.from(dock().querySelectorAll("li button"));
const replyCards = () => host.querySelectorAll('[data-revision-row] [role="group"]');
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });

describe("the docked answer panel", () => {
  test("takes the open question out of the reply", async () => {
    await show("probe");
    expect(options()).toHaveLength(3);
    expect(replyCards()).toHaveLength(0);
    expect(host.textContent).toContain("A lesson.");
    expect(button("I don't know")).toBeDefined();
    expect(button("Hint")).toBeUndefined();
  });

  test("a check arrives closed, and answers nothing until opened", async () => {
    await show("check");
    expect(options()).toHaveLength(0);
    expect(flow?.answering).toBe(false);
    await click(button("Open")!);
    expect(options()).toHaveLength(3);
  });

  test("a pick sends with its thinking and How sure, and leaves the box at once", async () => {
    await show("probe");
    await click(options()[1]);
    expect(options()[1].getAttribute("aria-pressed")).toBe("true");
    expect(flow?.needs).toBeNull();
    await act(async () => flow!.setSure(70));
    await act(async () => flow!.answer("The bounds differ."));
    expect(sent).toEqual(['Answer to q1: option 2, "It is zero"\nHow sure: 70\nThe bounds differ.']);
    // Gone before its row arrives, so a second press cannot answer twice.
    expect(flow).toBeNull();
    expect(options()).toHaveLength(0);
    expect(replyCards()).toHaveLength(0);
  });

  test("How sure rests on 50, drawn in its colour, and sends it untouched", async () => {
    await show("probe");
    const slider = () => dock().querySelector('[data-slot="slider"]')!;
    expect(dock().textContent).toContain("50%");
    expect(slider().getAttribute("class")).toContain("slider-range]]:bg-chart-3");
    await act(async () => flow!.setSure(20));
    expect(slider().getAttribute("class")).toContain("slider-range]]:bg-destructive");
    await act(async () => flow!.setSure(50));
    await click(options()[0]);
    await act(async () => flow!.answer("A guess."));
    expect(sent[0]).toContain("How sure: 50");
  });

  test("an answered question stays away until the next one can be answered", async () => {
    await show("probe");
    const seen: string[] = [];
    const look = () => {
      const text = dock().textContent ?? "";
      const now = text.includes("What comes next?") ? "next" : text.includes("What is the limit?") ? "old" : "none";
      if (seen[seen.length - 1] !== now) seen.push(now);
    };
    look();
    await click(options()[1]);
    await act(async () => flow!.answer("Because."));
    look();
    const apply = async (event: object, itemId?: number) => {
      await act(async () => useHarnessStore.getState().apply({ threadId: THREAD, runId: 2, itemId, provider: "claude", event } as never));
      await act(async () => useHarnessStore.getState().flushLive());
      look();
    };
    await apply({ type: "user_message", text: sent[0] }, 3);
    const reply = `~~~tutor-result\nid: q1\npick: 2\nsure: 50\nverdict: incorrect\ncorrect: 3\n---\nBecause.\n~~~\n\nIt is three.\n\n${question("q2", "probe").replace("What is the limit?", "What comes next?")}`;
    for (let i = 0; i < reply.length; i += 9) await apply({ type: "assistant_delta", text: reply.slice(i, i + 9) });
    await apply({ type: "assistant_message", text: reply }, 4);
    expect(seen).toEqual(["old", "none"]);
    await apply({ type: "run_settled", status: "completed", delivery: "delivered", answer_item_id: 4, work_item_ids: [] });
    await apply({ type: "turn_finished", status: "completed" });
    expect(seen).toEqual(["old", "none", "next"]);
    expect(flow?.locked).toBeNull();
  });

  test("a run that fails after an answer brings the question back", async () => {
    await show("probe");
    await act(async () => {
      useHarnessStore.setState({
        items: { [THREAD]: [...useHarnessStore.getState().items[THREAD]!, item(3, "user", 2, 'Answer to q1: option 1, "Nothing follows"')] },
        runs: { [THREAD]: { 1: run(1, 2), 2: { ...run(2, 0), status: "running" } } },
      });
    });
    expect(options()).toHaveLength(0);
    await act(async () => {
      useHarnessStore.setState({ runs: { [THREAD]: { 1: run(1, 2), 2: { ...run(2, 0), status: "failed" } } } });
    });
    expect(options()).toHaveLength(3);
  });

  for (const kind of ["probe", "prediction", "check", "practice"]) {
    test(`a ${kind} pick needs no thinking`, async () => {
      await show(kind);
      if (kind === "check") await click(button("Open")!);
      await click(options()[0]);
      expect(flow?.needs).toBeNull();
      expect(dock().querySelector('[role="status"]')).toBeNull();
      await act(async () => flow!.answer(""));
      const sure = kind === "prediction" ? "" : "\nHow sure: 50";
      expect(sent).toEqual([`Answer to q1: option 1, "Nothing follows"${sure}`]);
    });
  }

  test("the same pick again clears it", async () => {
    await show("probe");
    await click(options()[0]);
    await click(options()[0]);
    expect(flow?.answering).toBe(false);
  });

  test("a refused send gives the pick back", async () => {
    await show("probe");
    refuse = "The agent is not ready";
    await click(options()[2]);
    await act(async () => flow!.setSure(55));
    await act(async () => flow!.answer("Because."));
    expect(flow?.locked).toBeNull();
    expect([flow?.pick, flow?.sure]).toEqual([3, 55]);
  });

  test("the panel's words send alone", async () => {
    await show("practice");
    await click(button("Hint")!);
    expect(sent).toEqual(["Answer to q1: hint"]);
  });

  test("holds Hint and Show solution while a types card waits", async () => {
    await show("practice");
    await act(async () => {
      useHarnessStore.setState({
        items: {
          [THREAD]: [
            ...useHarnessStore.getState().items[THREAD]!,
            item(3, "user", 2, "can we do numeric?"),
            item(4, "assistant", 2, "~~~tutor-types\ntypes: numeric\n---\nSums.\n~~~"),
          ],
        },
      });
    });
    expect(button("Hint")!.hasAttribute("disabled")).toBe(true);
    expect(button("Show solution")!.hasAttribute("disabled")).toBe(true);
    expect(dock().textContent).toContain("Answer the question types card first");
    await act(async () => flow!.say("hint"));
    expect(sent).toEqual([]);
    // The open question can still be answered.
    expect(flow?.locked).toBeNull();
  });

  test("is read-only while the tutor works", async () => {
    await show("probe");
    await act(async () => {
      useHarnessStore.setState({ live: { [THREAD]: { running: true, streaming: "", thinking: "", toolOutput: {} } } });
    });
    expect(options()).toHaveLength(3);
    expect(options().every((b) => b.hasAttribute("disabled"))).toBe(true);
    expect(dock().textContent).toContain("Waiting for the tutor");
  });

  test("a session the skill started in Chat docks once its run is read", async () => {
    // The read fails here, which counts as a run that recorded no mode.
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await show("probe", { mode: "chat" });
    expect(options()).toHaveLength(3);
    quiet.mockRestore();
  });

  test("an answer message is tags over the thinking, and its card shows the same", async () => {
    const answer = 'Answer to q1: option 2, "It is zero"\nHow sure: 85\nBoth bounds are zero.';
    await show("probe");
    await act(async () => {
      useHarnessStore.setState({
        items: {
          [THREAD]: [
            ...useHarnessStore.getState().items[THREAD]!,
            item(3, "user", 2, answer),
            item(4, "assistant", 2, "~~~tutor-result\nid: q1\nverdict: correct\npick: 1\nsure: 10\n---\nLoose.\n~~~"),
          ],
        },
        runs: { [THREAD]: { 1: run(1, 2), 2: run(2, 4) } },
      });
    });
    expect(options()).toHaveLength(0);
    expect(host.textContent).toContain("Answer B");
    expect(host.textContent).toContain("85% sure");
    expect(host.textContent).not.toContain("Answer to q1");
    expect(replyCards()).toHaveLength(1);
    expect(replyCards()[0].querySelector('[role="meter"]')?.getAttribute("aria-valuenow")).toBe("85");
  });

  test("an answer with no thinking is tags alone, and its card has no Your thinking", async () => {
    await show("probe");
    await act(async () => {
      useHarnessStore.setState({
        items: {
          [THREAD]: [
            ...useHarnessStore.getState().items[THREAD]!,
            item(3, "user", 2, 'Answer to q1: option 2, "It is zero"\nHow sure: 85'),
            // The tutor's copy is not shown over what the student sent.
            item(4, "assistant", 2, "~~~tutor-result\nid: q1\nverdict: correct\npick: 2\n---\nInvented.\n~~~"),
          ],
        },
        runs: { [THREAD]: { 1: run(1, 2), 2: run(2, 4) } },
      });
    });
    const bubble = host.querySelector('[data-msg-id="3"]')!;
    expect(bubble.textContent).toBe("Answer B85% sure");
    expect(replyCards()[0].textContent).not.toContain("Your thinking");
    expect(replyCards()[0].textContent).not.toContain("Invented.");
  });
});
