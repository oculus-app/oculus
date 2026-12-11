import { invoke } from "@tauri-apps/api/core";
import type { Provider } from "./providers";
import type { ChatScope } from "./scope";
import type { RunRow } from "./runs";
import type { BridgeHealth, HarnessItem, HarnessRequest, QuestionAnswer, PermissionMode, QueuedMessage, TutorMode, ChatSources } from "./types";
import { sentTypes, type TutorType } from "./tutorTypes";
import type { SideChat, SideContext, SideSelection } from "./tutorSide";
import { openNotebookContext } from "@/lib/whiteboard/openNotebooks";
import { takePickedSkills } from "./skills";
import { useProposalStore } from "@/stores/chat/proposalStore";
import { sentShowMe } from "@/stores/chat/showMeStore";

export interface SendOptions {
  model?: string | null;
  reasoningEffort?: string | null;
  /** Only read when the send creates a plain Chat thread, which Rust refuses
   *  to create without one (`docs/harness.md`, "Subject scope and `@`"). */
  chatScope?: ChatScope;
  /** Only read on creation; the lecture decides the subject. */
  lectureId?: string | null;
  /** What the student has open (a lecture's moment, a notebook), appended to the prompt but never to the message. */
  context?: string | null;
  /** Playhead second; stored on the user row's `meta` as `{ at }`. */
  at?: number | null;
  /** The skills the student picked as chips in this message, by name. Rust
   *  names each to the agent in the prompt, never in the stored row. */
  skills?: string[];
  /** Studio's Ask for a change: the scratch videos its thread makes are
   *  never linked to it (user-row `meta.libraryChange`). */
  libraryChange?: boolean;
  /** Video choices saved as user-row meta.studio and carried through queued sends. */
  studioStyle?: import("@/components/studio/style/style").StudioStyle;
  /** Only read on creation: the permission mode the new chat starts with,
   *  picked before it had a thread (`useNewChatMode`). */
  startMode?: PermissionMode;
  /** Only read on creation: the tutor mode the new chat starts in, picked
   *  before it had a thread (`draftStore`). */
  startTutorMode?: TutorMode;
  /** Only read on creation: the question types the new chat starts with;
   *  left out for Suggested. */
  startTutorTypes?: TutorType[];
  /** This send ends the chat's pause: Continue, End session, or the first
   *  message after a session ended. */
  liftPause?: boolean;
  /** Only read on creation: the study sources the new chat starts with,
   *  picked the same way. */
  startSources?: ChatSources;
  /** The Show me switch as it was at this send (`showMeStore`), filled in by
   *  `harnessSend` and `harnessEditResend`; left out until the switch is
   *  read, when Rust reads the saved value itself. */
  showMe?: boolean;
}

/** `options` with the Show me switch as it is now, unless they carry one. */
export function withShowMe(options: SendOptions, now: boolean | undefined = sentShowMe()): SendOptions {
  return options.showMe != null || now == null ? options : { ...options, showMe: now };
}

/** How a message should reach a chat that is mid-turn (`Mode` in
 *  `harness/manager/policy.rs`). Every mode starts on an idle chat. Into a
 *  running turn, `auto` (the plain send) steers where the running run's
 *  bridge has `activeSteering` and queues where not, never restarting by
 *  itself; `queue` waits (⌘↩); `steer` falls back to a restart
 *  (`steerByRestart`), then to the queue; `restart` stops the turn and
 *  starts again with the message, or, where the bridge cannot restart,
 *  stops it and sends the message first afterwards. A slash command, a
 *  turn being stopped or not yet taken by its provider, a question
 *  waiting, or a turn the CLI started itself always queue. */
export type DeliveryMode = "auto" | "queue" | "steer" | "restart";

type MessagingInvoke = <T>(command: string, args: Record<string, unknown>) => Promise<T>;

/** An id for one thing the student did. Rust keeps the result under it
 *  (`harness_receipts`), so the same id sent again changes nothing and
 *  answers as the first call did. */
export function commandId(): string {
  return crypto.randomUUID();
}

/** Keep prompt dispatch behind card saves for every entry point. Explicit
 * dependencies let this ordering be checked without mocking global IPC. */
export function createHarnessMessaging(invokeCommand: MessagingInvoke, flushThread: (thread: number) => Promise<void>) {
  return {
    send: async (threadId: number | null, provider: Provider, text: string, options: SendOptions, mode?: DeliveryMode): Promise<number> => {
      if (threadId != null) await flushThread(threadId);
      return invokeCommand<number>("harness_send", { commandId: commandId(), threadId, provider, text, options, mode });
    },
    /** `provider` is the one the composer shows; omitted, the chat keeps its own. */
    editResend: async (threadId: number, itemId: number, text: string, options: SendOptions, provider?: Provider): Promise<void> => {
      await flushThread(threadId);
      return invokeCommand("harness_edit_resend", { commandId: commandId(), threadId, itemId, text, options, provider });
    },
  };
}

const messaging = createHarnessMessaging(invoke, (thread) => useProposalStore.getState().flushThread(thread));

export function harnessSend(
  threadId: number | null,
  provider: Provider,
  text: string,
  options: SendOptions,
  mode?: DeliveryMode,
): Promise<number> {
  const notebooks = openNotebookContext();
  const context = [options.context, notebooks].filter(Boolean).join("\n\n") || null;
  const skills = takePickedSkills(text);
  const withSkills = withShowMe(skills.length ? { ...options, skills } : options);
  return messaging.send(threadId, provider, text, notebooks ? { ...withSkills, context } : withSkills, mode);
}

/** Rewind to a question and send new text in its place. See docs/harness.md
 *  "Going back" for when the agent's own context cannot follow. It runs
 *  under the Show me switch as it is now. */
export const harnessEditResend = (threadId: number, itemId: number, text: string, options: SendOptions, provider?: Provider) =>
  messaging.editResend(threadId, itemId, text, withShowMe(options), provider);

/** Choose what a thread's next send uses. Rust stores it at once, mid-turn
 *  or not, and tells every view (`selected`); the running turn keeps what it
 *  was sent with, and a waiting message goes out under whatever is chosen
 *  when its turn comes. A send carries the composer's selection too, so a
 *  pick the student has not confirmed with a send need not be saved first.
 *  Rejects with the reason when the chat cannot move to `provider`: its
 *  bridge takes no handoff (`providerHandoff`), or the current provider
 *  still runs a background task. */
export function harnessSelectModel(threadId: number, provider: Provider, model: string | null, effort: string | null): Promise<void> {
  return invoke("harness_select_model", { commandId: commandId(), threadId, provider, model, effort });
}

/** Answer a request with one of its options. Rejects with the reason to
 *  show when it was already answered, has ended or its agent has gone; the
 *  answer's delivery follows on `request_updated`. */
export function harnessRespond(threadId: number, requestId: number, optionId: string, answers?: QuestionAnswer[]): Promise<void> {
  return invoke("harness_respond", { commandId: commandId(), threadId, requestId, optionId, answers: answers ?? null, feedback: null });
}

/** How the chat asks from its next run on. Rejects while a request waits. */
export function harnessSetPermissionMode(threadId: number, mode: PermissionMode): Promise<void> {
  return invoke("harness_set_permission_mode", { commandId: commandId(), threadId, mode });
}

/** What the chat's next run is: chat, a lesson or practice. */
export function harnessSetTutorMode(threadId: number, mode: TutorMode): Promise<void> {
  return invoke("harness_set_tutor_mode", { commandId: commandId(), threadId, mode });
}

/** The question types a tutoring chat may ask from its next run on; none is
 *  Suggested. */
export function harnessSetTutorTypes(threadId: number, types: TutorType[]): Promise<void> {
  return invoke("harness_set_tutor_types", { commandId: commandId(), threadId, types: sentTypes(types) ?? null });
}

/** Pause the chat's tutoring session from its next run on, or take back a
 *  pause no message has gone out under. */
export function harnessSetTutorPaused(threadId: number, paused: boolean): Promise<void> {
  return invoke("harness_set_tutor_paused", { commandId: commandId(), threadId, paused });
}

/** What the chat's next run is told to draw on, the whole list at once. */
export function harnessSetSources(threadId: number, sources: ChatSources): Promise<void> {
  return invoke("harness_set_sources", { commandId: commandId(), threadId, sources });
}

/** Send `text` in a side window's chat, or with null ask its unanswered
 *  message again, on the window's own agent, model and level (`selection`;
 *  null is the chat's). Resolves once the reply is saved, or false where the
 *  turn was stopped; rejects with why it failed. */
export function harnessSideAsk(
  chat: SideChat,
  context: SideContext,
  text: string | null,
  selection: SideSelection | null,
): Promise<boolean> {
  return invoke<boolean>("tutor_side_ask", {
    chat,
    context,
    text,
    // An unchosen model is sent empty: the agent's own default.
    selection: selection && { provider: selection.provider, model: selection.model ?? "", reasoningEffort: selection.effort },
  });
}

/** Stop the reply a side window is waiting for. */
export function harnessSideStop(chat: SideChat): Promise<void> {
  return invoke("tutor_side_stop", { chat });
}

/** `harnessEditResend` without the send: resolves to the question's text. */
export function harnessRewind(threadId: number, itemId: number): Promise<string> {
  return invoke<string>("harness_rewind", { commandId: commandId(), threadId, itemId });
}

/** A thread as Rust read it in one transaction (`harness/core/load.rs`):
 *  its rows and runs, what waits behind its turn, the answer text its open
 *  run has streamed so far, and the revision that covers them all. An
 *  envelope at or below `revision` tells of no new row, and `draft` holds
 *  every `assistant_delta` told below it. */
export interface HarnessSnapshot {
  revision: number;
  items: HarnessItem[];
  runs: RunRow[];
  queued: QueuedMessage[];
  /** What the agent asked, each shown by its `request` row. */
  requests: HarnessRequest[];
  draft?: { run_id: number; text: string } | null;
}

export function harnessLoad(threadId: number): Promise<HarnessSnapshot> {
  return invoke<HarnessSnapshot>("harness_load", { threadId });
}

export function harnessUnqueue(threadId: number, queueId: string): Promise<void> {
  return invoke("harness_unqueue", { commandId: commandId(), threadId, queueId });
}

/** "Send now": write a waiting message into the running turn, keeping its
 *  identity (`steer` and `queue` events follow). Rejects with the reason
 *  where the turn cannot take it; nothing changes then. */
export function harnessSteerQueued(threadId: number, queueId: string): Promise<void> {
  return invoke("harness_steer_queued", { commandId: commandId(), threadId, queueId });
}

export function harnessEditQueued(threadId: number, queueId: string, text: string): Promise<void> {
  return invoke("harness_edit_queued", { commandId: commandId(), threadId, queueId, text });
}

/** Put the waiting messages in `order` (their ids), first to go out first. */
export function harnessReorderQueued(threadId: number, order: string[]): Promise<void> {
  return invoke("harness_reorder_queued", { commandId: commandId(), threadId, order });
}

/** Stop a run and hold what waits behind it. `runId` is the run on screen
 *  (`liveRunId`); null stops whatever turn is open, one the agent started
 *  itself included. Stop for a run that already finished touches nothing.
 *  The turn ends when its CLI says so (`turn_finished`). */
export function harnessInterrupt(threadId: number, runId: number | null): Promise<void> {
  return invoke("harness_interrupt", { commandId: commandId(), threadId, runId });
}

/** Force stop: kill what is answering `runId`, for a CLI that ignored Stop
 *  (`stop_unresponsive`). Where the bridge's `sharedProcess` capability is
 *  true this ends every other chat's turn on that server too. A run that
 *  has since ended is left alone. */
export function harnessForceStop(threadId: number, runId: number): Promise<void> {
  return invoke("harness_force_stop", { commandId: commandId(), threadId, runId });
}

/** Lift the hold on a thread's queue (after a stop, a failed turn or a
 *  restart): its waiting messages go out again, in order. */
export function harnessResume(threadId: number): Promise<void> {
  return invoke("harness_resume", { commandId: commandId(), threadId });
}

export function harnessDeleteThread(threadId: number): Promise<void> {
  return invoke("harness_delete_thread", { commandId: commandId(), threadId });
}

/** The files only this chat attached (`.oculus/agents/attachments/<name>`), for the
 *  delete dialog; never what the agent made. */
export function harnessThreadAttachments(threadId: number): Promise<string[]> {
  return invoke<string[]>("harness_thread_attachments", { threadId });
}

/** After a chat is deleted: removes those of `paths` no chat still names,
 *  returning the ones removed. */
export function harnessDeleteAttachments(paths: string[]): Promise<string[]> {
  return invoke<string[]>("harness_delete_attachments", { paths });
}

/** The thread is on screen: stamps `viewed_at` (never `updated_at`) and
 *  returns it; null when the thread is gone. */
export async function harnessThreadViewed(threadId: number): Promise<string | null> {
  return invoke("harness_thread_viewed", { threadId });
}

/** Read through `useBridgeHealth`. `recheck` drops Rust's cached lookups
 *  (a login shell per provider) — Settings' Recheck button only. */
export function harnessHealth(recheck = false): Promise<BridgeHealth[]> {
  return invoke<BridgeHealth[]>("harness_health", { recheck });
}

/** How a CLI was installed, read from its binary's real path in Rust. */
export type UpdateSource = "brew" | "npm" | "bun" | "selfManaged";

/** One installed CLI against its newest published version. `available` is
 *  never true when the check failed (`error`). */
export interface UpdateInfo {
  provider: Provider;
  installed: string | null;
  latest: string | null;
  available: boolean;
  source: UpdateSource;
  /** The literal command `harnessUpdateRun` runs, shown with Copy. */
  command: string;
  error: string | null;
}

/** Missing CLIs are left out. Rust caches the registry answers for hours;
 *  `recheck` drops them. */
export function harnessUpdates(recheck = false): Promise<UpdateInfo[]> {
  return invoke<UpdateInfo[]>("harness_updates", { recheck });
}

/** Output streams on `harness-update`; one update runs at a time, so a second
 *  call while one runs rejects. */
export function harnessUpdateRun(provider: Provider): Promise<void> {
  return invoke<void>("harness_update_run", { provider });
}

/** The answer arrives as a `rate_limits` event; opencode has none. */
export function harnessRefreshRateLimits(provider: Provider): Promise<void> {
  return invoke<void>("harness_refresh_rate_limits", { provider });
}
