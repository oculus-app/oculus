import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import Database from "@tauri-apps/plugin-sql";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { parseHTML } from "linkedom";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import type { HarnessItem, HarnessThread, TutorMode, TutorPause } from "@/lib/harness";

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
  localStorage: {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  },
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let useSessionPanel: typeof import("@/components/harness/tutor/useSessionPanel").useSessionPanel;
let ThreadInfoCard: typeof import("@/components/harness/threadInfo/ThreadInfoCard").ThreadInfoCard;
let Timeline: typeof import("@/components/harness/timeline/Timeline").Timeline;
let TutorActionsContext: typeof import("@/components/harness/tutor/context").TutorActionsContext;
let PracticeChoices: typeof import("@/components/harness/tutor/PracticeMenu").PracticeChoices;
/** What the page's cards were last given. */
let actions: import("@/components/harness/tutor/context").TutorActions;
let useThreadInfo: typeof import("@/components/harness/threadInfo/useThreadInfo").useThreadInfo;
let useSourcesStore: typeof import("@/stores/chat/sourcesStore").useSourcesStore;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let useHarnessStore: typeof import("@/stores/chat/harnessStore").useHarnessStore;
let dbLoad: { mockRestore(): void } | undefined;
let logged: { mockRestore(): void } | undefined;
let saved: { mockRestore(): void } | undefined;

let root: Root;
let host: HTMLDivElement;
const sent: string[] = [];
const extras: unknown[] = [];
const modes: unknown[] = [];
const started: { text: string; options: unknown }[] = [];
/** Why the new chat is refused, null where it is made. */
let refuses: string | null = null;

const THREAD = 91;
const SHOWN = "oculus-thread-info-shown";

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    MutationObserver: noopObserver,
    IntersectionObserver: noopObserver,
    ResizeObserver: noopObserver,
    localStorage: globals.localStorage,
  });
  // A failed load leaves `getDb` uncached, so later test files open their own database.
  dbLoad = spyOn(Database, "load").mockRejectedValue(new Error("no database in this test"));
  // The reads this page makes of that database say so, once each.
  logged = spyOn(console, "error").mockImplementation(() => {});
  // Other test files replace `invoke` for the whole run, so the command is spied.
  saved = spyOn(await import("@/lib/harness/commands"), "harnessSetTutorMode").mockImplementation(async (id, mode) => {
    modes.push([id, mode]);
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ useSessionPanel } = await import("@/components/harness/tutor/useSessionPanel"));
  ({ ThreadInfoCard } = await import("@/components/harness/threadInfo/ThreadInfoCard"));
  ({ Timeline } = await import("@/components/harness/timeline/Timeline"));
  ({ TutorActionsContext } = await import("@/components/harness/tutor/context"));
  ({ PracticeChoices } = await import("@/components/harness/tutor/PracticeMenu"));
  ({ useThreadInfo } = await import("@/components/harness/threadInfo/useThreadInfo"));
  ({ useSourcesStore } = await import("@/stores/chat/sourcesStore"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ useHarnessStore } = await import("@/stores/chat/harnessStore"));
});

afterAll(() => {
  dbLoad?.mockRestore();
  logged?.mockRestore();
  saved?.mockRestore();
  for (const key of Object.keys(globals)) {
    const was = previous[key];
    if (was) Object.defineProperty(globalThis, key, was);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

beforeEach(() => {
  mockIPC(() => null);
  stored.clear();
  sent.length = 0;
  extras.length = 0;
  modes.length = 0;
  started.length = 0;
  refuses = null;
  host = document.createElement("div") as unknown as HTMLDivElement;
  document.body.appendChild(host as never);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const session = (mode: string, stage: string, fields = "", notes = "") =>
  `~~~tutor-session\nmode: ${mode}\nstage: ${stage}\n${fields}---\n${notes}\n~~~`;
const MAP = "~~~tutor-map\n---\nn1 [passed] Bounded sequences\nn2 [current] Sandwich theorem\nn1 --> n2\n~~~";

const reply = (...blocks: string[]): HarnessItem => ({
  id: 5,
  thread_id: THREAD,
  kind: "assistant",
  ref_id: null,
  content: [...blocks, "Words."].join("\n\n"),
  meta: null,
  created_at: "2026-11-27 10:00:00",
  run_id: null,
});

function Page({ items, mode, running, paused }: { items: HarnessItem[]; mode: TutorMode; running: boolean; paused: TutorPause | null }) {
  const thread = useHarnessStore((s) => s.threads.find((t) => t.id === THREAD));
  const scroller = useRef<HTMLDivElement>(null);
  const panel = useSessionPanel({
    thread: thread && { ...thread, tutor_mode: mode, tutor_paused: paused },
    items,
    subjects: [],
    draftKey: `thread:${THREAD}`,
    running,
    scroller,
    send: (text, extra) => {
      sent.push(text);
      extras.push(extra);
    },
    focusBox: () => {},
    startChat: async (text, options) => {
      started.push({ text, options });
      return refuses;
    },
  });
  actions = panel.actions;
  return (
    <TooltipProvider>
      <header>{panel.header}</header>
      {thread && panel.tabs && panel.info.shown && (
        <ThreadInfoCard
          thread={thread}
          items={items}
          subjects={[]}
          provider="claude"
          model={null}
          effort={null}
          usage={null}
          session={panel.tabs}
          onHeight={() => {}}
        />
      )}
      <TutorActionsContext.Provider value={panel.actions}>
        <Timeline items={items} threadId={THREAD} running={running} />
      </TutorActionsContext.Provider>
    </TooltipProvider>
  );
}

async function show(items: HarnessItem[], mode: TutorMode = "learn", running = false, paused: TutorPause | null = null) {
  useSourcesStore.setState({ byThread: { [THREAD]: { setting: "only", items: [{ fileId: 1, path: "courses/a/L05.pdf" }] } } });
  useHarnessStore.setState({
    threads: [{ id: THREAD, subject_id: null, tutor_mode: mode, parent_id: null, lecture_id: null } as HarnessThread],
    items: { [THREAD]: items },
  });
  await act(async () => root.render(<Page items={items} mode={mode} running={running} paused={paused} />));
}

const buttons = () => [...host.querySelectorAll("button")] as unknown as HTMLButtonElement[];
const button = (name: string) => buttons().find((b) => b.textContent?.trim() === name);
const card = () => host.querySelector('[aria-label="Session"]');
const press = async (b: HTMLButtonElement) => {
  const key = Object.keys(b).find((k) => k.startsWith("__reactProps"))!;
  const props = (b as unknown as Record<string, { onClick: (e: object) => void }>)[key];
  await act(async () => props.onClick({}));
};

describe("a session on the Chat page", () => {
  const teaching = reply(session("learn", "teach", "goal: Squeeze it.\nstep: n2\n"), MAP);

  test("teach shows the goal, the step, the sources and View map", async () => {
    await show([teaching]);
    const text = card()!.textContent!;
    expect(text).toContain("Squeeze it.");
    expect(text).toContain("Step 2 of 2");
    expect(text).toContain("Sources · Only these");
    expect(text).toContain("L05");
    expect(button("View map")).toBeDefined();
    expect(host.querySelector("header")!.textContent).toContain("Step 2 of 2");
  });

  test("an open problem shows nothing that names its target", async () => {
    await show(
      [reply(session("practice", "practice", "goal: Limits.\nproblem: 2\nhints: 1\ntarget: none\n"))],
      "practice",
    );
    const text = card()!.textContent!;
    expect(text).toContain("Problem 2");
    expect(text).toContain("Hint level 1");
    expect(text).not.toContain("Limits.");
    expect(text).not.toContain("Sources");
    await press(button("Hint")!);
    expect(sent).toEqual(["hint"]);
  });

  test("a waiting types card holds Hint and Show solution", async () => {
    const proposing = reply(
      session("practice", "practice", "problem: 2\nhints: 1\ntarget: none\n"),
      "~~~tutor-types\ntypes: numeric\n---\nSums.\n~~~",
    );
    await show([proposing], "practice");
    const panel = [...card()!.querySelectorAll("button")] as unknown as HTMLButtonElement[];
    const help = panel.filter((b) => ["Hint", "Show solution"].includes(b.textContent!.trim()));
    expect(help.map((b) => b.disabled)).toEqual([true, true]);
    expect(button("End session")!.disabled).toBe(false);
  });

  test("an ended problem tells its target and offers no hint", async () => {
    await show([reply(session("practice", "practice", "problem: 2\ntarget: Squeezing\n"))], "practice");
    expect(card()!.textContent).toContain("Squeezing");
    expect(button("Hint")).toBeUndefined();
  });

  test("End session sends once", async () => {
    await show([teaching]);
    await press(button("End session")!);
    await press(button("End session")!);
    expect(sent).toEqual(["End the session"]);
    expect(extras).toEqual([{ liftPause: true }]);
  });

  test("a paused session says so, holds Start lesson and keeps Hint", async () => {
    await show([reply(session("learn", "plan"), MAP)], "learn", false, "told");
    expect(card()!.textContent).toContain("Paused");
    expect(host.querySelector("header")!.textContent).toContain("Plan · Paused");
    expect(button("Start lesson")!.disabled).toBe(true);
    await show([reply(session("practice", "practice", "problem: 2\ntarget: none\n"))], "practice", false, "new");
    expect(card()!.textContent).toContain("Paused");
    expect(button("Hint")!.disabled).toBe(false);
  });

  test("nothing sends during a run", async () => {
    await show([teaching], "learn", true);
    expect(button("End session")!.disabled).toBe(true);
  });

  test("Start lesson sits under the plan's map", async () => {
    await show([reply(session("learn", "plan"), MAP)]);
    await press(button("Start lesson")!);
    expect(sent).toEqual(["Start lesson"]);
  });

  test.each(["close", "ended"])("at %s the panel offers the map above the summary", async (stage) => {
    await show([reply(session("learn", stage), MAP)]);
    const text = card()!.textContent!;
    expect(text.indexOf("View map")).toBeGreaterThan(-1);
    expect(text.indexOf("View map")).toBeLessThan(text.indexOf("Passed"));
  });

  test("an ended session shows its summary and goes Back to Chat without sending", async () => {
    await show([reply(session("learn", "ended", "", "Bounds"), MAP)]);
    expect(button("End session")).toBeUndefined();
    expect(card()!.textContent).toContain("Weak spots");
    await press(button("Back to Chat")!);
    expect(modes).toEqual([[THREAD, "chat"]]);
    expect(sent).toEqual([]);
  });

  const lesson = reply(session("learn", "ended", "goal: Squeeze it.\n", "Bounds"), MAP);

  test("an ended lesson's card offers Practice this", async () => {
    await show([lesson]);
    expect(button("Practice this")!.disabled).toBe(false);
  });

  test("its menu offers this chat or a new one", async () => {
    const picked: string[] = [];
    await act(async () =>
      root.render(<PracticeChoices onHere={() => picked.push("here")} onNew={() => picked.push("new")} />),
    );
    const rows = buttons();
    expect(rows.map((row) => row.querySelector("span span")!.textContent)).toEqual(["In this chat", "In a new chat"]);
    for (const row of rows) await press(row);
    expect(picked).toEqual(["here", "new"]);
  });

  test("Practice this in this chat switches to Practice, then asks", async () => {
    await show([lesson]);
    await act(async () => actions.practiceHere());
    expect(modes).toEqual([[THREAD, "practice"]]);
    expect(sent).toEqual(["Give me practice on what this lesson covered."]);
    expect(extras).toEqual([{ liftPause: true }]);
    expect(started).toEqual([]);
  });

  test("Practice this in a new chat sends the lesson's notes and leaves this chat", async () => {
    await show([lesson]);
    await act(async () => actions.practiceNew());
    expect(started).toHaveLength(1);
    expect(started[0].text).toContain("<pasted_text>");
    expect(started[0].text).toContain("Goal: Squeeze it.");
    expect(started[0].text).toContain("- Bounds");
    expect(started[0].options).toMatchObject({
      chatScope: "general",
      startTutorMode: "practice",
      startSources: { setting: "only" },
    });
    expect([modes, sent]).toEqual([[], []]);
  });

  test("a refused new chat says why on the card", async () => {
    refuses = "no room";
    await show([lesson]);
    await act(async () => actions.practiceNew());
    expect(host.querySelector("[data-tutor-summary]")!.textContent).toContain("no room");
  });

  test("a practice session's card offers no Practice this, nor does a run", async () => {
    await show([reply(session("practice", "ended"))], "practice");
    expect(button("Practice this")).toBeUndefined();
    await show([lesson], "learn", true);
    expect(button("Practice this")!.disabled).toBe(true);
  });

  test("in Chat the panel is gone and the card says so", async () => {
    const ended = { ...reply(session("learn", "ended")), run_id: 4 };
    await show([ended], "chat");
    expect(card()).toBeNull();
    expect(host.querySelector("header")!.textContent).toBe("");
    expect(host.textContent).toContain("Back in Chat.");
  });

  test("hiding the session card leaves the saved Thread info choice", async () => {
    stored.set(SHOWN, "true");
    let info!: ReturnType<typeof useThreadInfo>;
    function Info({ session }: { session: number | null }) {
      info = useThreadInfo({ current: null }, session);
      return null;
    }
    await act(async () => root.render(<Info session={THREAD} />));
    await act(async () => info.areaRef({ clientWidth: 1400, clientHeight: 900 } as HTMLDivElement));
    expect([info.floats, info.shown, info.tab]).toEqual([true, true, "session"]);
    await act(async () => info.toggle());
    expect(info.shown).toBe(false);
    // The chip brings it back on the session's tab.
    await act(async () => info.setTab("info"));
    await act(async () => info.showSession());
    expect([info.shown, info.tab]).toEqual([true, "session"]);
    await act(async () => info.showSession());
    expect(info.shown).toBe(false);
    expect(stored.get(SHOWN)).toBe("true");
    // Out of the session, Thread info is as it was left; another thread's
    // session opens by itself.
    await act(async () => root.render(<Info session={null} />));
    expect(info.shown).toBe(true);
    await act(async () => root.render(<Info session={THREAD + 1} />));
    expect(info.shown).toBe(true);
  });
});
