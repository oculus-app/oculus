// The spec's page: the real `Composer` on a fake Tauri, set up from the
// URL's `#` JSON (`Setup`), with what it sends and asks recorded on `window`.
import { SKILLS, SUBJECT } from "./stub";
import { useRef } from "react";
import { createRoot } from "react-dom/client";
import "./spec.css";
import ReactMarkdown from "react-markdown";
import { Composer } from "@/components/harness/composer/Composer";
import { LectureChatComposer } from "@/components/lectures/LectureChatComposer";
import { useProviderModels } from "@/hooks/agents/useProviderModels";
import { MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { TooltipProvider } from "@/components/ui/tooltip";
import { loadMaths } from "@/lib/maths";
import { routeEdit } from "@/lib/menu/editRouting";
import type { Subject } from "@/lib/db";
import type { HarnessItem, HarnessRun, HarnessThread } from "@/lib/harness";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useSkillStore } from "@/stores/chat/skillStore";
import { useStashStore } from "@/stores/chat/stashStore";
import { withShowMe } from "@/lib/harness/commands";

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
  /** Practice mode: the box is a practising chat's (with `question`, its
   *  open question is a practice one). */
  practice?: boolean;
  /** The lecture dock's composer (`LectureChatComposer`) in place of the
   *  Chat page's. */
  lecture?: boolean;
  /** Compact one-bar mode (the subject Overview's ask bar). */
  compact?: boolean;
  /** Custom placeholder text. */
  placeholder?: string;
  /** The pane's width in layout px; 720 when left out. */
  width?: number;
  /** The pane fills the window's height, the box this many px above its
   *  bottom edge, as in the app (the Chat page's 16, the dock's 8); else
   *  the pane is 720 tall in an 800px window. */
  bottom?: number;
  /** The pane clips what overflows it, as the lecture dock's does
   *  (`MediaDock`); the pane sits at the window's right edge. */
  clip?: boolean;
}

const setup: Setup = location.hash.length > 1 ? JSON.parse(decodeURIComponent(location.hash.slice(1))) : {};
const THREAD = 7;
const DRAFT_KEY = setup.unscoped ? "new:chat:spec" : `thread:${THREAD}`;
const threadId = setup.unscoped ? null : THREAD;

const w = window as unknown as Record<string, unknown>;
const sent: unknown[] = [];
const scopeAsks: number[] = [];
/** The Show me value each send went out with, as `harnessSend` fills it. */
const showMeSent: (boolean | null)[] = [];
w.__showMeSent = showMeSent;
w.__sent = sent;
w.__scopeAsks = scopeAsks;
w.__draft = () => useDraftStore.getState().drafts[DRAFT_KEY] ?? "";
w.__pastes = () => (useDraftStore.getState().pastes[DRAFT_KEY] ?? []).map((p) => p.text);
w.__skillStore = useSkillStore;
w.__stash = () => useStashStore.getState().entries.map((e) => e.text);
w.__focusBox = () => focusTextBox(document.querySelector("[data-composer-frame]"));
w.__written = () => useDraftStore.getState().tutorPicks[DRAFT_KEY]?.written ?? [];
/** The Edit menu's Undo (`false`) or Redo, as the shell sends it. */
w.__editMenu = (redo: boolean) => routeEdit(redo);

if (setup.draft != null) useDraftStore.getState().setDraft(DRAFT_KEY, setup.draft);
const TUTOR_MODE = setup.practice ? "practice" : setup.learn || setup.question ? "learn" : null;
if (TUTOR_MODE) useDraftStore.getState().setTutorMode(DRAFT_KEY, TUTOR_MODE);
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
  tutor_mode: TUTOR_MODE,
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
      style={{
        height: setup.bottom != null ? "100vh" : 720,
        width: setup.width ?? 720,
        padding: 24,
        paddingBottom: setup.bottom ?? 24,
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
        ...(setup.clip ? { overflow: "hidden", marginLeft: "auto" } : {}),
      }}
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
      {setup.lecture ? <LectureDock /> : <Composer
        compact={!!setup.compact}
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
          showMeSent.push(withShowMe(extra ?? {}).showMe ?? null);
        }}
        onStop={() => {}}
        placeholder={setup.placeholder}
        threadId={threadId}
        tutorDock={!setup.compact}
        tutorControl={!setup.compact}
        paneRef={setup.noPane ? undefined : pane}
        autoFocus
      />}
    </div>
  );
}

/** The lecture dock's composer, on the same thread and draft. */
function LectureDock() {
  const { providers } = useProviderModels("claude");
  const at = useRef(0);
  return (
    <LectureChatComposer
      draftKey={DRAFT_KEY}
      subjectId={SUBJECT.id}
      providers={providers}
      provider="claude"
      model="claude-sonnet-5-5"
      reasoning="medium"
      running={!!setup.running}
      usage={null}
      rateLimits={[]}
      atRef={at}
      moment={false}
      onMoment={() => {}}
      onProvider={() => {}}
      onModel={() => {}}
      onReasoning={() => {}}
      onSend={(text, mode) => {
        sent.push({ text, mode: mode ?? null, skills: [] });
      }}
      onStop={() => {}}
      threadId={threadId}
    />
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
