import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act } from "react";
import { expandWithin } from "@/lib/ui/expandable";
import type { Root } from "react-dom/client";
import type { HarnessEnvelope, HarnessItem, HarnessRun } from "@/lib/harness";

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
let CompactMd: typeof import("@/components/markdown/MdComponents").CompactMd;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let itemsFor: typeof import("@/stores/chat/harnessStore").itemsFor;
let dbLoad: { mockRestore(): void } | undefined;

let root: Root;
let host: HTMLDivElement;

const THREAD = 43;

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
  ({ CompactMd } = await import("@/components/markdown/MdComponents"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useHarnessStore, itemsFor } = await import("@/stores/chat/harnessStore"));
});

beforeEach(() => {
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

function LiveTimeline() {
  const items = useHarnessStore((s) => itemsFor(THREAD, s.items));
  const running = useHarnessStore((s) => s.live[THREAD]?.running ?? false);
  return (
    <TooltipProvider>
      <Timeline items={items} threadId={THREAD} running={running} />
    </TooltipProvider>
  );
}

const question = (id: string, kind = "check", stem = "What is the limit?") =>
  `~~~tutor-question\nid: ${id}\nkind: ${kind}\ntype: choice\n---\n${stem}\n\n- Nothing follows\n- It is zero\n- It is three\n~~~`;
const result = (id: string, header: string, thinking = "The bounds differ.") =>
  `~~~tutor-result\nid: ${id}\n${header}\n---\n${thinking}\n~~~`;
const explain = (id: string) => `~~~tutor-why\nid: ${id}\n---\n- "It is three": both bounds reach it.\n~~~`;
const wrong = result("q1", "pick: 1\nsure: 70\nverdict: incorrect\ncorrect: 3");

function item(id: number, kind: HarnessItem["kind"], run: number, content: string, patch: Partial<HarnessItem> = {}): HarnessItem {
  return {
    id,
    thread_id: THREAD,
    kind,
    ref_id: null,
    content,
    meta: kind === "tool" ? JSON.stringify({ kind: "bash", name: "Bash", input: { command: "ls" }, ok: true }) : null,
    created_at: `2026-11-27 10:00:${String(id).padStart(2, "0")}`,
    run_id: run,
    ...patch,
  };
}

const run = (id: number, answer: number | null, status: HarnessRun["status"] = "completed"): HarnessRun => ({
  id,
  status,
  delivery: "delivered",
  answer_item_id: answer,
  started_ms: 0,
  ended_ms: status === "running" ? null : 5_000,
  provider: "claude",
});

async function show(items: HarnessItem[], runs: HarnessRun[]) {
  useHarnessStore.setState({
    items: { [THREAD]: items },
    runs: { [THREAD]: Object.fromEntries(runs.map((r) => [r.id, r])) },
  });
  await act(async () => {
    root.render(<LiveTimeline />);
  });
}

const cards = () => Array.from(host.querySelectorAll('[role="group"][aria-label$=" question"]'));
const marks = (card: Element) => Array.from(card.querySelectorAll('[role="img"]')).map((m) => m.getAttribute("aria-label"));
const button = (card: Element, label: string) =>
  Array.from(card.querySelectorAll("button")).find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
const row = (id: number) => host.querySelector(`[data-revision-row="${id}"]`)!;
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });

const asked = [item(1, "user", 1, "Teach me limits"), item(2, "assistant", 1, `A lesson.\n\n${question("q1")}\n\nWhat comes to your mind?`)];
const graded = (blocks: string) => [
  ...asked,
  item(3, "user", 2, "A, 70, the bounds differ"),
  item(4, "assistant", 2, `${blocks}\n\nLook at the bounds again.`),
];

describe("question cards in a thread", () => {
  test("an open question is a card, and its source is not shown", async () => {
    await show(asked, [run(1, 2)]);
    expect(cards()).toHaveLength(1);
    expect(row(2).textContent).toContain("A lesson.");
    expect(row(2).textContent).toContain("It is three");
    expect(row(2).textContent).not.toMatch(/tutor-|kind: check/);
    expect(marks(cards()[0])).toEqual([]);
  });

  test("a graded answer is drawn in the graded reply, with its why folded", async () => {
    await show(graded(`${wrong}\n\n${explain("q1")}`), [run(1, 2), run(2, 4)]);
    expect(cards()).toHaveLength(1);
    expect(row(2).textContent).not.toContain("It is three");
    const card = row(4).querySelector('[role="group"]')!;
    expect(card.textContent).toContain("Incorrect");
    expect(marks(card)).toEqual(["Your pick, not correct", "Correct answer"]);
    expect(card.querySelector('[role="meter"]')?.getAttribute("aria-valuenow")).toBe("70");
    expect(card.textContent).not.toContain("both bounds reach it");
    expect(card.textContent).not.toContain("The bounds differ.");
    await click(button(card, "Why")!);
    expect(card.textContent).toContain("both bounds reach it");
    expect(button(card, "Hide why")).toBeDefined();
    await click(button(card, "Your thinking")!);
    expect(card.textContent).toContain("The bounds differ.");
  });

  test("the How sure bar is coloured by its number, not by the verdict", async () => {
    for (const [sure, fill] of [
      [0, "bg-destructive"],
      [25, "bg-destructive"],
      [30, "bg-chart-3"],
      [50, "bg-chart-3"],
      [75, "bg-success/55"],
      [90, "bg-success/55"],
      [100, "bg-success"],
    ] as const) {
      await show(graded(result("q1", `pick: 1\nsure: ${sure}\nverdict: incorrect\ncorrect: 3`)), [run(1, 2), run(2, 4)]);
      const bar = row(4).querySelector('[role="meter"]')!.firstElementChild!;
      expect(bar.getAttribute("class")!.split(" ")).toContain(fill);
    }
  });

  test("a rewind that removes the result brings the open question back", async () => {
    await show(graded(wrong), [run(1, 2), run(2, 4)]);
    expect(row(2).querySelector('[role="group"]')).toBeNull();
    await act(async () => {
      useHarnessStore.setState({ items: { [THREAD]: asked } });
    });
    expect(row(2).querySelector('[role="group"]')).not.toBeNull();
  });

  test("an unexplained probe locks Why; a prediction shows no How sure", async () => {
    await show(
      [
        item(1, "assistant", 1, question("q1", "probe")),
        item(2, "assistant", 2, result("q1", "pick: none\nverdict: unknown\ncorrect: 2")),
        item(3, "assistant", 3, question("q2", "prediction", "What next?")),
        item(4, "assistant", 4, result("q2", "pick: 1\nsure: 40\nverdict: incorrect\ncorrect: 2")),
      ],
      [run(1, 1), run(2, 2), run(3, 3), run(4, 4)],
    );
    const [probe, prediction] = cards();
    expect(probe.textContent).toContain("Didn't know");
    expect(button(probe, "Why, locked")).toBeDefined();
    expect(prediction.textContent).toContain("Incorrect");
    expect(prediction.querySelector('[role="meter"]')).toBeNull();
    expect(prediction.innerHTML).toContain("text-warning");
    expect(prediction.innerHTML).not.toContain("text-destructive");
  });

  test("a wrong practice attempt marks only the pick", async () => {
    await show(
      [
        item(1, "assistant", 1, question("q1", "practice")),
        item(2, "assistant", 2, `${wrong}\n\n${explain("q1")}`),
      ],
      [run(1, 1), run(2, 2)],
    );
    const [open, attempt] = cards();
    expect(marks(open)).toEqual([]);
    expect(marks(attempt)).toEqual(["Your pick, not correct"]);
    expect(button(attempt, "Why, locked")).toBeDefined();
  });

  test("a reply written twice around a tool call draws one card, outside the fold", async () => {
    const text = `${wrong}\n\n${question("q2", "check", "And this one?")}`;
    await show(
      [
        ...asked,
        item(3, "user", 2, "A, 70"),
        item(4, "assistant", 2, text, { display_role: "commentary" }),
        item(5, "tool", 2, "ls"),
        item(6, "assistant", 2, text, { display_role: "answer" }),
      ],
      [run(1, 2), run(2, 6)],
    );
    expect(cards()).toHaveLength(2);
    expect(row(6).querySelectorAll('[role="group"]')).toHaveLength(2);
  });

  test("a card written only before a tool call stays in view", async () => {
    await show(
      [
        item(1, "user", 1, "Teach me"),
        item(2, "assistant", 1, question("q1"), { display_role: "commentary" }),
        item(3, "tool", 1, "ls"),
        item(4, "assistant", 1, "What comes to your mind?", { display_role: "answer" }),
      ],
      [run(1, 4)],
    );
    expect(cards()).toHaveLength(1);
  });

  test("a bad block stays as its source", async () => {
    await show([item(1, "assistant", 1, "~~~tutor-question\nid: q1\n---\nNo options here\n~~~")], [run(1, 1)]);
    expect(cards()).toHaveLength(0);
    expect(host.textContent).toContain("No options here");
  });

  test("a streaming reply never shows source, and its card survives the commit", async () => {
    const full = `A lesson.\n\n${question("q1")}`;
    useHarnessStore.setState({
      items: { [THREAD]: [item(1, "user", 1, "Teach me")] },
      runs: { [THREAD]: { 1: run(1, null, "running") } },
      live: { [THREAD]: { running: true, streaming: full.slice(0, full.indexOf("- It is zero")), thinking: "", toolOutput: {} } },
    });
    await act(async () => {
      root.render(<LiveTimeline />);
    });
    expect(host.textContent).toContain("Writing a question…");
    expect(host.textContent).not.toContain("Nothing follows");
    expect(cards()).toHaveLength(0);

    await act(async () => {
      useHarnessStore.setState({ live: { [THREAD]: { running: true, streaming: full, thinking: "", toolOutput: {} } } });
    });
    expect(cards()).toHaveLength(1);
    const before = cards()[0];

    const env: HarnessEnvelope = { threadId: THREAD, provider: "claude", runId: 1, itemId: 2, event: { type: "assistant_message", text: full } };
    await act(async () => {
      useHarnessStore.getState().fold(env);
    });
    expect(cards()).toHaveLength(1);
    expect(cards()[0] === before).toBe(true);
  });
});

describe("a reply streaming a fence", () => {
  const stream = async (text: string) => {
    useHarnessStore.setState({
      items: { [THREAD]: [item(1, "user", 1, "Teach me")] },
      runs: { [THREAD]: { 1: run(1, null, "running") } },
      live: { [THREAD]: { running: true, streaming: text, thinking: "", toolOutput: {} } },
    });
    await act(async () => {
      root.render(<LiveTimeline />);
    });
  };

  for (const opening of ["~~~", "~~~tutor", "~~~tutor-", "```tu"])
    test(`a fence opened as ${opening} draws no code while its name arrives`, async () => {
      await stream(`A lesson.\n\n${opening}`);
      expect(host.textContent).toContain("A lesson.");
      expect(host.querySelector("pre")).toBeNull();
    });

  test("a code block draws as it streams", async () => {
    await stream("A lesson.\n\n~~~python\nprint(1)");
    expect(host.querySelector("pre")?.textContent).toContain("print(1)");
    await stream("A lesson.\n\n~~~\n");
    expect(host.querySelector("pre")).not.toBeNull();
  });

  test("a lesson map shows its placeholder until it closes", async () => {
    await stream("The route.\n\n~~~tutor-map\n---\nn1 [todo] Limits");
    expect(host.textContent).toContain("Drawing the lesson map…");
    expect(host.textContent).not.toContain("n1 [todo]");
  });
});

const lesson = [
  "~~~tutor-session\nmode: learn\nstage: plan\ngoal: Squeeze a sequence.\n---\n~~~",
  "The route.",
  "~~~tutor-map\n---\nn1 [passed] Bounded sequences\nn2 [todo] Sandwich theorem\nn1 --> n2\n~~~",
].join("\n\n");

describe("a lesson map in a thread", () => {
  const steps = () => Array.from(host.querySelectorAll('[aria-label="Lesson map"] [role="listitem"]'));
  test("the session block draws nothing and the map names each step's status", async () => {
    await show([item(1, "user", 1, "Teach me"), item(2, "assistant", 1, lesson)], [run(1, 2)]);
    expect(row(2).textContent).toContain("The route.");
    expect(row(2).textContent).not.toMatch(/tutor-|stage: plan|-->|Squeeze a sequence/);
    expect(steps().map((step) => [step.getAttribute("data-status"), step.textContent])).toEqual([
      ["passed", "Bounded sequences1 · Passed"],
      ["todo", "Sandwich theorem2 · Goal · To do · Unlocked by 1"],
    ]);
    expect(row(2).querySelectorAll("svg path[marker-end]")).toHaveLength(1);
    expect(row(2).textContent).not.toContain("Show all");
    expect(row(2).querySelector('[aria-label="Open map"]')).not.toBeNull();
    // A copied selection takes the block.
    expect(row(2).querySelector("[data-md]")?.getAttribute("data-md")).toContain("~~~tutor-map\n---\nn1 [passed]");
  });

  test("a column too narrow for the picture lists the steps, and the map still opens", async () => {
    const proto = dom.window.HTMLElement.prototype;
    Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => 300 });
    try {
      const branches = "~~~tutor-map\n---\nn1 [current] Limits\nn2 [todo] Bounds\nn3 [todo] Signs\nn1 --> n2\nn1 --> n3\n~~~";
      await show([item(1, "user", 1, "Teach me"), item(2, "assistant", 1, branches)], [run(1, 2)]);
      expect(steps().map((step) => step.textContent)).toEqual([
        "1LimitsCurrent",
        "2BoundsTo doUnlocked by 1",
        "3SignsTo doUnlocked by 1",
      ]);
      expect(row(2).querySelector("svg path[marker-end]")).toBeNull();
      expect(row(2).querySelector('[aria-label="Open map"]')).not.toBeNull();
    } finally {
      delete (proto as { clientWidth?: number }).clientWidth;
    }
  });

  test("a tall drawing is cut short, opens from its button and shows whole for a find", async () => {
    const chain = [
      "~~~tutor-map\n---",
      ...[1, 2, 3, 4, 5, 6].map((n) => `n${n} [todo] Idea ${n}`),
      ...[1, 2, 3, 4, 5].map((n) => `n${n} --> n${n + 1}`),
      "~~~",
    ].join("\n");
    await show([item(1, "user", 1, "Teach me"), item(2, "assistant", 1, chain)], [run(1, 2)]);
    const button = () => Array.from(row(2).querySelectorAll("button")).find((b) => b.textContent === "Show all 6 steps");
    expect(button()).toBeDefined();
    expect(steps()).toHaveLength(6);

    await act(async () => expandWithin(row(2), { sync: false, query: "elsewhere" }));
    expect(button()).toBeDefined();
    await act(async () => expandWithin(row(2), { sync: false, query: "idea 6" }));
    expect(button()).toBeUndefined();
    await act(async () => expandWithin(row(2), { sync: false, query: "" }));
    expect(button()).toBeDefined();
  });

  test("a map in a reply written before a tool call draws after its fold", async () => {
    const rows = [
      item(1, "user", 1, "Teach me"),
      item(2, "assistant", 1, lesson, { display_role: "commentary" }),
      item(3, "tool", 1, "ok"),
      item(4, "assistant", 1, "Start with this?", { display_role: "answer" }),
    ];
    await show(rows, [run(1, 4)]);
    expect(steps().at(-1)!.textContent).toContain("Sandwich theorem");
  });

  test("a map the app cannot read stays as its source", async () => {
    await show([item(1, "user", 1, "Teach me"), item(2, "assistant", 1, "~~~tutor-map\nflowchart TD\n~~~")], [run(1, 2)]);
    expect(row(2).textContent).toContain("flowchart TD");
  });
});

describe("outside a chat reply", () => {
  test("a tutor block in a document is only code", async () => {
    await act(async () => {
      root.render(<CompactMd text={question("q1")} />);
    });
    expect(cards()).toHaveLength(0);
    expect(host.textContent).toContain("kind: check");
  });
});
