// The spec's page: the real `Composer` on a fake Tauri, set up from the
// URL's `#` JSON (`Setup`), with what it sends and asks recorded on `window`.
import { SKILLS, SUBJECT } from "./stub";
import { useRef } from "react";
import { createRoot } from "react-dom/client";
import "./spec.css";
import ReactMarkdown from "react-markdown";
import { Composer } from "@/components/harness/composer/Composer";
import { MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { TooltipProvider } from "@/components/ui/tooltip";
import { loadMaths } from "@/lib/maths";
import type { Subject } from "@/lib/db";
import type { HarnessItem, HarnessRun, HarnessThread } from "@/lib/harness";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useSkillStore } from "@/stores/chat/skillStore";
import { useStashStore } from "@/stores/chat/stashStore";

export interface Setup {
  /** The draft the box opens with. */
  draft?: string;
  /** Learn mode: the box is a tutoring chat's. */
  learn?: boolean;
  /** A turn is running, which a message can steer. */
  running?: boolean;
  /** No subject chosen yet: Enter asks for one. */
  unscoped?: boolean;
  /** Earlier messages in the thread, oldest first, for ArrowUp. */
  history?: string[];
  /** No pane to take half of: the box keeps the dock's own cap. */
  noPane?: boolean;
  /** A tutor's open question in Learn mode: its card's header lines
   *  (`type: code`, `language: python`, `parts: a, b`). */
  question?: string;
  /** A reply drawn above the box, as markdown (for its code blocks). */
  message?: string;
  /** Dark mode. */
  dark?: boolean;
  /** The maths engine loads only when the case calls `__loadMaths()`. */
  lateMaths?: boolean;
}

const setup: Setup = location.hash.length > 1 ? JSON.parse(decodeURIComponent(location.hash.slice(1))) : {};
const THREAD = 7;
const DRAFT_KEY = setup.unscoped ? "new:chat:spec" : `thread:${THREAD}`;
const threadId = setup.unscoped ? null : THREAD;

const w = window as unknown as Record<string, unknown>;
const sent: unknown[] = [];
const scopeAsks: number[] = [];
w.__sent = sent;
w.__scopeAsks = scopeAsks;
w.__draft = () => useDraftStore.getState().drafts[DRAFT_KEY] ?? "";
w.__pastes = () => (useDraftStore.getState().pastes[DRAFT_KEY] ?? []).map((p) => p.text);
w.__skillStore = useSkillStore;
w.__stash = () => useStashStore.getState().entries.map((e) => e.text);
w.__focusBox = () => focusTextBox(document.querySelector("[data-composer-frame]"));
w.__written = () => useDraftStore.getState().tutorPicks[DRAFT_KEY]?.written ?? [];

if (setup.draft != null) useDraftStore.getState().setDraft(DRAFT_KEY, setup.draft);
if (setup.learn || setup.question) useDraftStore.getState().setTutorMode(DRAFT_KEY, "learn");
if (setup.dark) document.documentElement.classList.add("dark");

const stamp = "2026-12-01 10:00:00";
const thread: HarnessThread = {
  id: THREAD,
  provider: "claude",
  provider_session_id: null,
  model: "claude-sonnet-5-5",
  subject_id: SUBJECT.id,
  lecture_id: null,
  title: "Spec",
  status: setup.running ? "running" : "idle",
  usage: null,
  created_at: stamp,
  updated_at: stamp,
  tutor_mode: setup.learn || setup.question ? "learn" : null,
} as HarnessThread;
const items: HarnessItem[] = (setup.history ?? []).map((content, i) => ({
  id: 100 + i,
  thread_id: THREAD,
  kind: "user",
  ref_id: null,
  content,
  meta: null,
  created_at: stamp,
}));
if (setup.question)
  items.push({
    id: 300,
    thread_id: THREAD,
    kind: "assistant",
    ref_id: null,
    content: `A lesson.\n\n~~~tutor-question\nid: q1\nkind: probe\n${setup.question}\n---\nWrite the function.\n~~~`,
    meta: null,
    created_at: stamp,
    run_id: 1,
  });
const done = { id: 1, status: "completed", delivery: "delivered", answer_item_id: null, started_ms: 0, ended_ms: null } as HarnessRun;
const run = { id: 500, status: "running", delivery: "delivered", answer_item_id: null, started_ms: Date.now(), ended_ms: null, provider: "claude" } as HarnessRun;
useHarnessStore.setState((s) => ({
  threads: [thread],
  items: { ...s.items, [THREAD]: items },
  runs: { ...s.runs, [THREAD]: setup.running ? { [done.id]: done, [run.id]: run } : { [done.id]: done } },
  live: setup.running ? { ...s.live, [THREAD]: { ...(s.live[THREAD] ?? {}), running: true } as never } : s.live,
}));

const subjects = [
  {
    id: SUBJECT.id,
    code: SUBJECT.code,
    name: "Test subject",
    term_name: null,
    term_sort: null,
    is_current: true,
    workflow_state: "available",
    selected: true,
    last_synced_at: null,
    created_at: stamp,
  },
] satisfies Subject[];

function Page() {
  const pane = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={pane}
      className="bg-background text-foreground"
      style={{ height: 720, width: 720, padding: 24, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}
    >
      {setup.message && (
        <div data-spec="message">
          <ReactMarkdown components={MD_COMPONENTS}>{setup.message}</ReactMarkdown>
        </div>
      )}
      {/* A pill-like control: takes no focus, puts a skill chip at the caret. */}
      <button
        type="button"
        data-spec="insert-skill"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (w.__handle as { insertSkill(start: number | null, name: string): void } | null)?.insertSkill(null, SKILLS[0])}
      >
        Insert skill
      </button>
      <textarea data-spec="scratch" style={{ height: 40 }} />
      <Composer
        draftKey={DRAFT_KEY}
        provider="claude"
        model="claude-sonnet-5-5"
        reasoning="medium"
        subjects={subjects}
        subjectId={SUBJECT.id}
        unscoped={!!setup.unscoped}
        onChooseScope={() => scopeAsks.push(Date.now())}
        running={!!setup.running}
        usage={null}
        rateLimits={[]}
        onProvider={() => {}}
        onModel={() => {}}
        onReasoning={() => {}}
        onSend={(text, mode, extra) => {
          sent.push({ text, mode: mode ?? null, skills: extra?.skills ?? [] });
        }}
        onStop={() => {}}
        threadId={threadId}
        tutorDock
        tutorControl
        paneRef={setup.noPane ? undefined : pane}
        autoFocus
      />
    </div>
  );
}

window.addEventListener("error", (e) => console.error("window error", e.message));
function mount() {
  createRoot(document.getElementById("root") as HTMLElement).render(
    <TooltipProvider delayDuration={500}>
      <Page />
    </TooltipProvider>,
  );
  w.__ready = true;
}
w.__loadMaths = () => loadMaths();
if (setup.lateMaths) mount();
else void loadMaths().catch(() => {}).finally(mount);
