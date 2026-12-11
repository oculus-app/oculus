import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { useStudioStyle } from "./useStudioStyle";
import { SkillPills } from "./SkillPills";
import type { SendOptions } from "@/lib/harness";
import { SendControls } from "@/components/harness/composer/SendControls";
import { useTutorPause } from "@/components/harness/composer/useTutorPause";
import { PauseBar } from "@/components/harness/tutor/PauseBar";
import type { BoxKey, MentionInputHandle } from "@/components/harness/mentions/types";
import { toChunks } from "@/components/harness/mentions/chunks";
import { ComposerEditor } from "@/components/harness/composer/editor/ComposerEditor";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { TutorEditor } from "@/components/harness/composer/box/TutorEditor";
import { useTutorBox } from "@/components/harness/composer/box/useTutorBox";
import { isBlankDraft, joinDrafts } from "@/lib/harness/codeDraft";
import { headedParts, tabForTyping, writtenDrafts } from "@/lib/harness/tutorAnswers";
import { isPauseMessage, PAUSE_MESSAGE } from "@/lib/harness/tutorPause";
import { usePresence } from "@/hooks/ui/usePresence";
import { ComposerMenu } from "@/components/harness/mentions/ComposerMenu";
import { useComposerTools } from "@/components/harness/composer/useComposerTools";
import { isStashKey, useComposerStash } from "@/components/harness/composer/useComposerStash";
import { StashMenu } from "@/components/harness/composer/StashMenu";
import { usePromptHistory } from "@/hooks/agents/usePromptHistory";
import { noteUsedLanguages } from "@/components/code/languages/languageUse";
import { notePickedSkills } from "@/lib/harness/skills";
import { ModelPicker } from "@/components/harness/composer/ModelPicker";
import { InsertMenu } from "@/components/harness/composer/insert/InsertMenu";
import { UsageMeter } from "@/components/harness/composer/UsageMeter";
import { ThreadBanners } from "@/components/harness/composer/ThreadBanners";
import { ComposerFrame } from "@/components/harness/composer/ComposerFrame";
import { RequestTray } from "@/components/harness/composer/requestTray/RequestTray";
import { useRequestTray } from "@/components/harness/composer/requestTray/useRequestTray";
import { QuestionPanel } from "@/components/harness/composer/QuestionPanel";
import { QuestionEditor } from "@/components/harness/composer/QuestionEditor";
import { useQuestionComposer } from "@/components/harness/composer/useQuestionComposer";
import { useTutorAnswer } from "@/components/harness/composer/useTutorAnswer";
import { AnswerPanel } from "@/components/harness/tutor/AnswerPanel";
import { cn } from "@/lib/utils";
import { ChatSettings } from "@/components/harness/composer/settings/ChatSettings";
import { ShowMeSwitch } from "@/components/harness/composer/ShowMeSwitch";
import { useStackedBar } from "@/components/harness/composer/useStackedBar";
import { canSend, UNSCOPED_PLACEHOLDER } from "@/components/harness/composer/sendGate";
import { CompactSettings, type AnswersFrom } from "@/components/harness/composer/settings/CompactSettings";
import { useRunControls } from "@/components/harness/composer/useRunControls";
import { useSendMode } from "@/components/harness/composer/useSendMode";
import { type Subject } from "@/lib/db";
import {
  awaitsApproval,
  busyPlaceholder,
  defaultSelection,
  enterKey,
  parseAnswer,
  type DeliveryMode,
  providerLabel,
  type Provider,
  type RateWindow,
  type ThreadUsage,
} from "@/lib/harness";
import { useProviderModels } from "@/hooks/agents/useProviderModels";
import { useAttachments } from "@/hooks/agents/useAttachments";
import { AttachmentStrip } from "@/components/harness/attachments/AttachmentStrip";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { signInState, useSignInStatus } from "@/hooks/agents/useSignInStatus";
import { SignInDialog, useSignIn } from "@/components/harness/SignInDialog";
import { useDictation } from "@/components/harness/dictation/useDictation";
import { DictationBar, DictationMic, DictationFeedback } from "@/components/harness/dictation/DictationControls";
import { DictationRow } from "@/components/harness/dictation/DictationRow";
import { isMac } from "@/lib/platform";

/** The empty box's hint, naming its two menus. */
export const COMPOSER_PLACEHOLDER = "Ask anything. @ files, / skills";
/** The hint while a tutor's question is open: what Send would do with the
 *  box's words, so an answer is never typed where it goes out as a message. */
export function answerPlaceholder(flow: { written: boolean; pick: number | null }): string {
  if (flow.written) return "Write your answer";
  return flow.pick == null ? "Ask about the question, or pick an option above to answer" : "Add your reasoning if you like, then send";
}

/**
 * The chat box: text, then the + menu (`InsertMenu`), model picker / usage /
 * send+stop. Enter sends, Shift+Enter breaks. While a turn runs, Enter
 * steers it (it queues only where the turn cannot take it) and ⌘⇧↩ steers
 * the oldest waiting message (`useSendMode`); the send button shows which
 * before the press. Stop names the run on screen and holds the queue, and with the box
 * empty the main button resumes it. A rewind hands its question back as
 * `restore`. A waiting question or approval is a tray on top of the box in
 * its frame (`ComposerFrame`); an empty box's Enter and Escape answer an
 * approval (`useRequestTray`). A tutor's open question docks above them
 * (`AnswerPanel`): with an option picked, Send answers it, with the box's words
 * if any; a written one is typed into the box's own answer editors. On the
 * Chat page the box grows to half the pane and expands, in every mode; in a
 * tutoring chat it also takes code (`useTutorBox`). A running session can be
 * paused from the bar above the box (`PauseBar`), and
 * an empty Send then asks at once (`useTutorPause`).
 * Scope is chosen above the box, only while the thread is new; a new Chat
 * thread chooses it in `NewThreadDialog` and, while it has none,
 * the box is `unscoped`: it keeps collecting but will not send. `@` mentions
 * insert library paths (drawn as chips by `ComposerEditor`), never file content.
 * Unsent text lives in `draftStore` under `draftKey`, so it outlives the box;
 * so do long pastes, held as cards in the attachment strip.
 * `compact` is one bar: the + menu (`InsertMenu`, `large`), the text, then a
 * settings button (`CompactSettings`: model, level, mode, usage), the mic and
 * send, on a 32px row. From a second line the text takes the bar's width and
 * the + and right controls drop to a row under it (`useStackedBar`);
 * attachments sit above it. While it dictates the whole bar is the recording
 * (`DictationRow`), whose Send sends the text as it lands.
 * A box whose turns have no tools (`answersFrom`) offers no `@` or `/` menu.
 * Show me (`ShowMeSwitch`) follows the settings button in the full row and
 * comes before it in the compact bar, unless `showMe` is off.
 */
/** Exit duration of `bar-swap-motion` (`styles/utilities.css`). */
const BAR_SWAP_EXIT_MS = 130;

export function skillsInText(text: string, known: ReadonlySet<string> | null | undefined): string[] {
  if (!known?.size || !text.includes("/")) return [];
  return toChunks(text, known).flatMap((c) => (c.kind === "skill" ? [c.name] : []));
}

/** Tracks presence with `bar-swap-motion`, skipping the enter animation on
 *  initial mount or draft switch so a cold composer draws quietly in place. */
function useBarPresence(open: boolean, resetKey: string) {
  const presence = usePresence(open, BAR_SWAP_EXIT_MS);
  const track = useRef({ key: resetKey, open, animate: false });
  if (track.current.key !== resetKey) {
    track.current = { key: resetKey, open, animate: false };
  } else if (track.current.open !== open) {
    track.current = { key: resetKey, open, animate: true };
  }
  return { ...presence, animate: track.current.animate };
}

export interface ComposerHandle {
  insertSkill(name: string): void;
  removeSkill(name: string): void;
  toggleSkill(name: string): void;
}

export function Composer({
  ref: composerHandle,
  draftKey,
  provider,
  model,
  reasoning,
  locked,
  refused,
  switchFrom,
  subjects,
  subjectId,
  unscoped = false,
  onChooseScope,
  running,
  usage,
  rateLimits,
  restore,
  onRestored,
  onProvider,
  onModel,
  onReasoning,
  onSend,
  onStop,
  onResume,
  onForceStop,
  autoFocus,
  dropRef,
  onDropping,
  onPickedSkills,
  placeholder,
  threadId = null,
  compact = false,
  studioStyle = false,
  skillPills = false,
  tutorControl = false,
  sourcesControl = false,
  tutorDock = false,
  sessionBar,
  answersFrom,
  showMe = true,
  paneRef,
}: {
  ref?: Ref<ComposerHandle>;
  /** Whose draft this box shows (`draftKey` in `stores/chat/draftStore.ts`). */
  draftKey: string;
  provider: Provider;
  model: string | null;
  /** Reasoning effort for the next turn; null leaves the flag off. */
  reasoning: string | null;
  /** The agents an open chat cannot move to (`useSwitchLock`); none for a new one. */
  locked?: (provider: Provider) => boolean;
  /** Rust's reason for refusing the last model pick (`pickStore`). */
  refused?: string | null;
  /** The agent the chat leaves with its next message (`pendingSwitch`). */
  switchFrom?: Provider | null;
  subjects: Subject[];
  /** null is the general thread — the whole library. */
  subjectId: number | null;
  /** A new Chat thread with no subject or General chosen yet: it will not
   *  send, and the placeholder says why. */
  unscoped?: boolean;
  /** Asks for the scope when Enter or the send button is pressed while
   *  `unscoped`; without it those presses do nothing. */
  onChooseScope?: () => void;
  running: boolean;
  usage: ThreadUsage | null;
  rateLimits: RateWindow[];
  /** What Stop dropped from the queue; `n` makes the same text twice two restores. */
  restore?: { text: string; n: number } | null;
  onRestored?: () => void;
  onProvider: (p: Provider) => void;
  onModel: (m: string | null) => void;
  onReasoning: (level: string | null) => void;
  /** `mode`: how the message enters a running turn; none on an idle chat. A
   *  returned string is why the send was refused. */
  onSend: (text: string, mode?: DeliveryMode, extra?: SendOptions) => unknown;
  /** Stop the run the box showed (null: a turn the CLI started itself). */
  onStop: (runId: number | null) => Promise<void> | void;
  /** Lift the hold on the open thread's queue; without it the box never
   *  offers Resume. */
  onResume?: () => Promise<void>;
  /** Kill what answers a run that ignored Stop (`stop_unresponsive`). */
  onForceStop?: (runId: number) => Promise<void>;
  autoFocus?: boolean;
  /** A wider drop target than the box (the page around it), which then draws
   *  its own overlay from `onDropping`. */
  dropRef?: RefObject<HTMLElement | null>;
  onDropping?: (over: boolean) => void;
  /** Fires whenever the skill chips inside the box change. */
  onPickedSkills?: (skills: string[]) => void;
  /** The empty box's hint; a running turn's own wins. */
  placeholder?: string;
  /** The open thread, whose notices (`ThreadBanners`) sit above the box. */
  threadId?: number | null;
  /** One bar with a settings menu in place of the control row (the subject
   *  Overview's ask bar, Studio's Ask for a change). */
  compact?: boolean;
  studioStyle?: boolean;
  /** Show the quick skill pills in the fixed-height slot above the box while
   *  no skill chip is active; they swap out smoothly when a skill is picked. */
  skillPills?: boolean;
  /** Offer Chat, Learn and Practice, and a session's question types, in the
   *  control row (Chat page only). */
  tutorControl?: boolean;
  /** Offer the chat's study sources there too (Chat page only). */
  sourcesControl?: boolean;
  /** Dock the tutor's open question on the box (Chat page only). */
  tutorDock?: boolean;
  /** What this box's turns answer from, where that is fixed and they have no
   *  tools (a side window): its compact settings show it in place of the
   *  permission mode, and the box has no `@` files or `/` skills. */
  answersFrom?: AnswersFrom;
  /** The tutoring session's chip, first in the bar above the box, where its
   *  pause sits (Chat page only). */
  sessionBar?: ReactNode;
  /** Offer the Show me switch; off where answers never cite course
   *  material (Studio's Ask for a change, a side window). */
  showMe?: boolean;
  /** The pane a tutoring box may take half the height of. */
  paneRef?: RefObject<HTMLElement | null>;
}) {
  /** The serialized message (chips as paths); emptiness checks read this. */
  const text = useDraftStore((s) => s.drafts[draftKey] ?? "");
  const setDraft = useDraftStore((s) => s.setDraft);
  const ref = useRef<MentionInputHandle>(null);
  /** A waiting question's typed answer: its own editor, so attachments and
   *  the stash keep to the message while dictation reaches the answer. */
  const answerRef = useRef<MentionInputHandle>(null);
  /** A tutor's written answer, in editors of its own for the same reason. */
  const writtenRef = useRef<MentionInputHandle>(null);
  /** Send was pressed on the recording (`DictationRow`): the dictated text
   *  goes out once it is in the box. `dictated` counts those landings. */
  const [sendsDictated, setSendsDictated] = useState(false);
  const [dictated, setDictated] = useState(0);
  const dictation = useDictation(draftKey, (transcript) => {
    (answerRef.current ?? writtenRef.current ?? ref.current)?.append(transcript);
    if (sendsDictated) setDictated((n) => n + 1);
  });
  // A dictation that ends any other way sends nothing.
  useEffect(() => {
    if (!dictation.busy) setSendsDictated(false);
  }, [dictation.busy]);
  /** The box's turns have no tools, so it offers no files, skills or commands. */
  const toolless = !!answersFrom;
  const tools = useComposerTools({ subjectId, input: ref });
  const mentions = tools.menu;
  /** The skills a `/name` in the box may be drawn as. */
  const skillNames = toolless ? null : tools.skillNames;
  const [picked, setPicked] = useState<string[]>(() => skillsInText(text, skillNames));
  const reportPicked = (next: string[]) =>
    setPicked((prev) => (prev.length === next.length && prev.every((s, i) => s === next[i]) ? prev : next));
  useEffect(() => { reportPicked(ref.current?.pickedSkills() ?? []); }, [draftKey, skillNames]);
  useEffect(() => { onPickedSkills?.(picked); }, [picked, onPickedSkills]);
  const studio = useStudioStyle(studioStyle, threadId, subjects.find((s) => s.id === subjectId)?.code ?? null, picked);
  const styleBar = useBarPresence(Boolean(studio.leading), draftKey);
  const lastStyle = useRef<ReactNode>(null);
  if (studio.leading) lastStyle.current = studio.leading;
  const renderedStyle = studio.leading || (styleBar.mounted ? lastStyle.current : null);
  const sending = useRef(false);
  const skillNamesRef = useRef(tools.skillNames);
  skillNamesRef.current = tools.skillNames;
  /** Stable, so the memoised pills skip a keystroke's render. */
  const toggleSkill = useCallback((name: string) => {
    const current = ref.current?.pickedSkills() ?? [];
    if (current.includes(name)) ref.current?.removeSkill(name);
    else if (skillNamesRef.current?.has(name)) ref.current?.insertSkill(null, name);
  }, []);
  useImperativeHandle(composerHandle, () => ({
    insertSkill(name) {
      if (tools.skillNames?.has(name)) ref.current?.insertSkill(null, name);
    },
    removeSkill(name) {
      ref.current?.removeSkill(name);
    },
    toggleSkill,
  }), [tools.skillNames, toggleSkill]);
  /** The drop target for attachments: the whole box, not just the editor. */
  const wrapRef = useRef<HTMLDivElement>(null);
  /** Which editor is up, for the hooks made before the box's shape is known. */
  const writingRef = useRef(false);
  /** The box on screen, read when a file lands. */
  const shown = useRef({
    get current(): MentionInputHandle | null {
      return writingRef.current ? writtenRef.current : ref.current;
    },
  }).current;
  /** Pasted/dropped files, written to the library as they arrive and put in
   *  the sentence as chips; pictures also on the shelf; long pastes as cards. */
  const att = useAttachments(dropRef ?? wrapRef, draftKey, { input: shown });
  useEffect(() => onDropping?.(att.dropping), [att.dropping, onDropping]);
  const history = usePromptHistory({ threadId, input: ref, text });
  const stash = useComposerStash({ input: ref, text, att });

  // Restored text goes before anything typed since, because it was typed first;
  // its pasted blocks go back to being cards.
  const takeBackRef = useRef(att.takeBack);
  takeBackRef.current = att.takeBack;
  useEffect(() => {
    if (!restore) return;
    if (tutorDock && isPauseMessage(restore.text)) return onRestored?.();
    // An answer goes back into the panel; only its thinking into the box, and
    // a written one into its own boxes.
    const answer = tutorDock ? parseAnswer(restore.text) : null;
    const rest = takeBackRef.current(answer ? answer.thinking : restore.text);
    const store = useDraftStore.getState();
    if (answer?.said.kind === "option") {
      store.setTutorPick(draftKey, {
        id: answer.id,
        question: null,
        pick: answer.said.pick,
        sure: answer.sure,
        open: true,
      });
    }
    if (answer?.said.kind === "written") {
      const held = store.tutorPicks[draftKey];
      const typed = (held?.id === answer.id && held.written) || [];
      const back = writtenDrafts(rest, headedParts(rest));
      store.setTutorPick(draftKey, {
        id: answer.id,
        question: null,
        pick: null,
        sure: answer.sure,
        open: true,
        tab: "answer",
        written: Array.from({ length: Math.max(back.length, typed.length) }, (_, i) =>
          joinDrafts(back[i] ?? "", typed[i] ?? ""),
        ),
      });
    } else if (rest) {
      if (ref.current) ref.current.prepend(rest);
      else store.setDraft(draftKey, joinDrafts(rest, store.drafts[draftKey] ?? ""));
    }
    onRestored?.();
  }, [restore, onRestored]);

  // Only the selected provider's CLI is asked for its models.
  const { providers: pickerProviders } = useProviderModels(provider);

  // Warn only on a measured `out` (never `unknown`), and never disable sending:
  // the status is a cached read the student can change from a terminal.
  const { statuses, recheck } = useSignInStatus();
  const signedOut = signInState(statuses, provider) === "out";
  const [signInOpen, setSignInOpen] = useState(false);
  const signIn = useSignIn(recheck);

  // A turn always names an explicit model + level: fill an empty selection as
  // soon as the list arrives, rather than sending with none.
  const active = pickerProviders.find((p) => p.id === provider);
  useEffect(() => {
    if (model || !active || active.loading || active.models.length === 0) return;
    const pick = defaultSelection(active.models);
    if (!pick.model) return;
    onModel(pick.model);
    onReasoning(pick.reasoning);
  }, [model, active, onModel, onReasoning]);

  // A request waits on the student: a message sent now queues behind it.
  const asking = useHarnessStore((s) => threadId != null && awaitsApproval(s.requests[threadId]));
  // The oldest waiting approval is the tray on top of the box.
  const tray = useRequestTray(threadId);
  // A question waits, once no approval does (an approval outranks it, as in
  // the sidebar): the box is its typed answer, and Enter answers it.
  const asked = useQuestionComposer(threadId, draftKey);
  const question = tray ? null : asked;
  const frameRef = useRef<HTMLDivElement>(null);
  const [barLeading, setBarLeading] = useState<HTMLDivElement | null>(null);
  const [barText, setBarText] = useState<HTMLDivElement | null>(null);
  const [barControls, setBarControls] = useState<HTMLDivElement | null>(null);
  const stacked = useStackedBar(compact ? barText : null, barControls, text, barLeading);
  const pause = useTutorPause({
    enabled: tutorDock,
    threadId,
    draftKey,
    running,
    asked: !!tray || !!question,
    onSend: (message, extra) => onSend(message, undefined, extra),
  });
  /** What every send of this box carries: once a session has ended, the lift
   *  of a pause it left saved. */
  const lifting: SendOptions = pause.lifts ? { liftPause: true } : {};
  const tutor = useTutorAnswer({
    enabled: tutorDock,
    threadId,
    draftKey,
    running,
    held: tray ? "approval" : question ? "question" : null,
    pasted: att.texts.length > 0,
    onSend: (message, extra) => onSend(message, undefined, { ...extra, ...lifting }),
    onTakeBack: (words) => {
      // As a restored message's thinking is: pasted blocks back to cards.
      const rest = takeBackRef.current(words);
      if (!rest) return;
      if (ref.current) ref.current.prepend(rest);
      else useDraftStore.getState().setDraft(draftKey, joinDrafts(rest, useDraftStore.getState().drafts[draftKey] ?? ""));
    },
  });
  const box = useTutorBox({
    docks: tutorDock,
    asked: !!question,
    threadId,
    draftKey,
    tutor,
    paneRef,
    wrapRef,
  });
  writingRef.current = box.writing;
  /** A written answer's boxes: no chips, skills or history. */
  const plain = box.writing;
  /** The caret is in a code block or a `$$` block, where Return adds a
   *  line and ⌘↩ sends. */
  const [inCode, setInCode] = useState(false);
  /** Return adds a line: in code, and in a multi-part answer. */
  const lines = box.lines || inCode;
  useEffect(() => {
    if (plain) mentions.close();
    reportPicked(plain ? [] : (ref.current?.pickedSkills() ?? []));
  }, [plain]);
  // A pill puts a chip in the box, which only the mention box holds.
  const showPills = skillPills && picked.length === 0 && !plain;
  const pillsBar = useBarPresence(showPills, draftKey);

  /** What the box on screen would send as words. */
  const typed = box.writing ? (tutor?.body ?? "") : isBlankDraft(text) ? "" : text;
  const ready = typed.trim().length > 0 || att.items.length > 0 || att.texts.length > 0;
  const asks = pause.sendsEmpty({ empty: !ready, picked: tutor?.pick != null });
  /** The press is a whole answer, so an empty box still sends: a picked option. */
  const answers = !!tutor?.answering && !tutor.needs;
  const mode = useSendMode({ threadId, running, text: typed });
  const controls = useRunControls({
    threadId,
    running,
    hasDraft: ready,
    ready: canSend({ ready: ready || asks || answers, unscoped, choose: onChooseScope != null }),
    writing: att.writing,
    action: mode.shown,
    onStop,
    onResume,
  });

  /** Send, queue or steer (`useSendMode`); while a file is still being
   *  written the box is kept as is. */
  const send = async () => {
    if (unscoped) return onChooseScope?.();
    if (dictation.busy || sending.current) return;
    if (asks) return pause.ask();
    // Enter passes the button's state by: a half-made answer is never sent.
    if (tutor?.needs) return;
    sending.current = true;
    try {
    const skills = ref.current?.pickedSkills() ?? [];
    const extra = await studio.prepare(skills);
    if (extra == null) return;
    const message = await att.prepare(typed, { allowEmpty: answers });
    if (message == null) return;

    notePickedSkills(message, skills);
    noteUsedLanguages(message);
    // A written answer is the flow's to clear; the plain box keeps its words.
    if (!box.writing) ref.current?.clear();
    mentions.close();
    if (tutor?.answering) return tutor.answer(message, { ...extra, skills });
    // Rust re-checks the mode against the turn as it is when the send lands.
    onSend(message, mode.mode, { ...extra, ...lifting, skills });
    } finally { sending.current = false; }
  };

  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (dictated) void sendRef.current();
  }, [dictated]);
  // The recording stood where the text is: the caret goes back to it.
  const wasDictating = useRef(false);
  useEffect(() => {
    if (compact && wasDictating.current && !dictation.busy) focusTextBox(frameRef.current);
    wasDictating.current = dictation.busy;
  }, [compact, dictation.busy]);

  const strip = (
    <AttachmentStrip
      items={att.items}
      onDetach={att.detach}
      confirming={att.confirming}
      onConfirmDetach={att.confirmDetach}
      onCancelDetach={att.cancelDetach}
      texts={att.texts}
      onEditText={att.editText}
      onDetachText={att.detachText}
      onPutBack={(t) => ref.current?.append(t)}
      subjectId={subjectId}
    />
  );
  /** Every editor's keys, the mention box's and the plain ones'. */
  const boxKey = (e: BoxKey) => {
    // The menu's claimed keys come back prevented, so a pick never sends.
    if (!plain) mentions.keyDown(e);
    if (e.defaultPrevented) return;
    // An empty box's Enter and Escape answer the waiting approval.
    if (tray?.press(e, e.nativeEvent.isComposing, { focus: "editor", draftEmpty: !ready, menuOpen: !plain && mentions.shown })) {
      e.preventDefault();
      return;
    }
    // The stash and the history are the plain box's: an answer is neither.
    if (!box.writing) stash.keyDown(e);
    else if (isStashKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!plain) history.keyDown(e);
    if (e.defaultPrevented) return;
    const action = enterKey(e, unscoped, isMac, box.lines || e.inCode);
    if (action) e.preventDefault();
    if (action === "send") void send();
    if (action === "steer-oldest") mode.steerOldest();
    if (action === "hold") onChooseScope?.();
  };
  const hint =
    asking || running
      ? busyPlaceholder({
          approval: asking ? (tray?.request.provider ?? provider) : null,
          plain: mode.plain,
          steer: mode.steer,
          lines,
        })
      : unscoped
        ? UNSCOPED_PLACEHOLDER
        : // The Ask box is the plain one, hint and all.
          tutor && !box.asking
          ? answerPlaceholder(tutor)
          : (placeholder ?? COMPOSER_PLACEHOLDER);
  const editor = question ? (
    <QuestionEditor flow={question} inputRef={answerRef} onLanguage={box.setLanguage} />
  ) : (
    <TutorEditor
      box={box}
      tutor={tutor}
      answerRef={writtenRef}
      placeholder={hint}
      onKeyDown={boxKey}
      onFiles={att.attach}
    >
      {(tall) => (
        // Keyed: the editor reads its text once, at mount.
        <ComposerEditor
          key={draftKey}
          ref={ref}
          initialText={text}
          skills={skillNames}
          language={box.language}
          autoFocus={autoFocus && !box.swapped}
          tall={tall}
          onEdit={(next, caret, masked, skills, anchor, code) => {
            setInCode(code);
            reportPicked(skills);
            setDraft(draftKey, next);
            if (!toolless) mentions.track(next, caret, masked, anchor);
            const tab = tutor?.written ? tabForTyping(tutor, next) : null;
            if (tab) tutor!.setTab(tab);
          }}
          onLanguage={box.setLanguage}
          onFiles={att.attach}
          onPasteText={att.attachText}
          onBlur={mentions.close}
          oneLinePlaceholder={compact}
          onKeyDown={boxKey}
          placeholder={hint}
        />
      )}
    </TutorEditor>
  );
  const sendControls = (
    <SendControls
      large={compact}
      stop={controls.stop}
      send={
        question
          ? { kind: "send", label: question.primaryLabel, disabled: !question.ready || question.busy }
          : asks
            ? { kind: "send", label: PAUSE_MESSAGE, disabled: false }
            : tutor?.answering
              ? { kind: "send", label: "Send answer", disabled: !!tutor.needs || (controls.send?.disabled ?? true) }
              : controls.send
      }
      onStop={controls.stopNow}
      onSend={question ? question.primary : () => void send()}
      onResume={controls.resumeNow}
    />
  );
  const requestNode = question ? (
    <QuestionPanel flow={question} onOther={() => focusTextBox(frameRef.current)} />
  ) : tray ? (
    <RequestTray tray={tray} />
  ) : null;
  // The tutor's question stays above a request's tray, read-only meanwhile.
  const trayNode = tutor ? (
    <>
      {/* An empty Send that asks needs nothing of the answer. */}
      <AnswerPanel flow={asks ? { ...tutor, needs: null } : tutor} />
      {requestNode && <div className="border-t border-border">{requestNode}</div>}
    </>
  ) : (
    requestNode
  );
  const frame = {
    ref: frameRef,
    dropping: att.dropping && !dropRef,
    tray: trayNode,
    stacked: !question && (tray?.count ?? 0) > 1,
  };

  // A restored stash goes into the plain box, so not while an answer has it.
  const stashed = !box.writing && stash.menu.entries.length > 0;
  const hasTopBar = skillPills || styleBar.mounted || stashed || pause.shown || !!sessionBar;

  return (
    <div ref={wrapRef} className="flex flex-col gap-1.5">
      {hasTopBar && (
        <div className="relative mb-0.5 grid h-8 min-h-8 grid-cols-[1fr_auto_1fr] items-center gap-1.5 px-0.5">
          {styleBar.mounted && renderedStyle && (
            <div
              data-state={styleBar.animate ? styleBar.state : undefined}
              className="bar-swap-motion col-start-1 row-start-1 flex min-w-0 items-center justify-start"
            >
              {renderedStyle}
            </div>
          )}
          {pillsBar.mounted && (
            <div
              data-state={pillsBar.animate ? pillsBar.state : undefined}
              className="bar-swap-motion col-span-full row-start-1 flex min-w-0 justify-center overflow-hidden"
            >
              <SkillPills active={picked} onToggle={toggleSkill} />
            </div>
          )}
          {(pause.shown || sessionBar) && (
            <div className="col-span-2 col-start-1 row-start-1 flex min-w-0 items-center gap-1.5">
              {sessionBar}
              {pause.shown && <PauseBar pause={pause} />}
            </div>
          )}
          {stashed && (
            <div className="relative z-10 col-start-3 row-start-1 flex justify-end">
              <StashMenu {...stash.menu} />
            </div>
          )}
        </div>
      )}

      {/* Portals out and positions itself at the caret. */}
      <ComposerMenu {...mentions.menu} />

      <DictationFeedback dictation={dictation} />

      {pause.shown && pause.refused && (
        <div className="px-0.5 text-[11px] text-destructive">Couldn't pause: {pause.refused}</div>
      )}

      {att.error && (
        <div className="px-0.5 text-[11px] text-destructive">{att.error}</div>
      )}
      {(controls.error ?? mode.error) && (
        <div className="px-0.5 text-[11px] text-destructive">{controls.error ?? mode.error}</div>
      )}
      {/* The open picker shows its own refusal; once it closes, the box does. */}
      {refused && !tools.modelOpen && (
        <div role="alert" className="px-0.5 text-[11px] text-destructive">{refused}</div>
      )}

      {signedOut && (
        <div className="flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground">
          <span>{providerLabel(provider)} is signed out.</span>
          <button
            type="button"
            onClick={() => setSignInOpen(true)}
            className="cursor-pointer text-brand underline-offset-2 hover:underline"
          >
            Sign in
          </button>
        </div>
      )}

      {signInOpen && (
        <SignInDialog
          provider={provider}
          run={signIn.run?.provider === provider ? signIn.run : null}
          onStart={() => signIn.start(provider)}
          onCode={(code) => signIn.submitCode(code)}
          onCancel={() => signIn.cancel()}
          onClose={() => {
            if (signIn.run?.result) signIn.clear();
            setSignInOpen(false);
          }}
        />
      )}

      <ThreadBanners
        threadId={threadId}
        provider={provider}
        rateLimits={rateLimits}
        onResume={onResume}
        onForceStop={onForceStop}
      />

      {compact && !question && strip}
      {compact ? (
        <ComposerFrame
          {...frame}
          radius="rounded-2xl"
          className={cn(
            "flex items-end gap-x-2 p-1.5",
            dictation.busy ? "cursor-default" : "cursor-text",
            stacked && !dictation.busy && "flex-wrap",
          )}
          onClick={(e) => !dictation.busy && focusAtEnd(e.target, e.currentTarget)}
        >
          {!dictation.busy && (
            <div ref={setBarLeading} className="flex shrink-0 items-center">
              <InsertMenu
                large
                editor={() => (question ? answerRef.current : shown.current)}
                canType={!question || question.question.allowsTypedAnswer}
                onFiles={question || toolless ? undefined : att.attach}
                noFilesNote={toolless ? "This chat opens no files." : undefined}
                language={box.language}
              />
            </div>
          )}
          {/* As tall as the controls on one line, so the first line sits level
              with them; from a second line it takes the row (`useStackedBar`).
              Kept mounted under a recording, which appends to it. */}
          <div
            ref={setBarText}
            className={cn(
              "min-w-0 py-2",
              stacked ? "order-first basis-full px-2" : "flex-1",
              dictation.busy && "hidden",
            )}
          >
            {editor}
          </div>
          {dictation.busy ? (
            <DictationRow
              dictation={dictation}
              sendsAfter={sendsDictated}
              onSend={
                question
                  ? undefined
                  : () => {
                      setSendsDictated(true);
                      void dictation.finish();
                    }
              }
            />
          ) : (
            <div ref={setBarControls} className={cn("flex shrink-0 items-center gap-0.5", stacked && "ml-auto")}>
              {showMe && !toolless && <ShowMeSwitch compact />}
              <CompactSettings
                providers={pickerProviders}
                provider={provider}
                locked={locked}
                refused={refused}
                switchFrom={switchFrom}
                model={model}
                reasoning={reasoning}
                onProvider={onProvider}
                onModel={onModel}
                onReasoning={onReasoning}
                modelOpen={tools.modelOpen}
                onModelOpenChange={tools.setModelOpen}
                threadId={threadId}
                usage={usage}
                rateLimits={rateLimits}
                answersFrom={answersFrom}
              />
              <DictationMic dictation={dictation} large />
              {sendControls}
            </div>
          )}
        </ComposerFrame>
      ) : (
        <ComposerFrame {...frame} radius="rounded-xl" className="flex flex-col gap-4 px-3 py-3">
          <div className="flex flex-col gap-2">
            {!question && strip}
            {editor}
          </div>
          {dictation.busy ? (
            <DictationBar dictation={dictation} />
          ) : (
            <div className="@container/controls flex flex-wrap items-center gap-x-1 gap-y-1.5">
              <InsertMenu
                className="-ml-1.5"
                editor={() => (question ? answerRef.current : shown.current)}
                canType={!question || question.question.allowsTypedAnswer}
                onFiles={question ? undefined : att.attach}
                language={box.language}
              />
              <ModelPicker
                providers={pickerProviders}
                provider={provider}
                locked={locked}
                refused={refused}
                switchFrom={switchFrom}
                model={model}
                reasoning={reasoning}
                onProvider={onProvider}
                onModel={onModel}
                onReasoning={onReasoning}
                open={tools.modelOpen}
                onOpenChange={tools.setModelOpen}
              />
              <ChatSettings
                threadId={threadId}
                draftKey={draftKey}
                provider={provider}
                subjectId={subjectId}
                subjects={subjects}
                unscoped={unscoped}
                tutor={tutorControl}
                sources={sourcesControl}
                chip={!!sessionBar}
              />
              {showMe && !toolless && <ShowMeSwitch />}
              {/* One group, so a narrow pane wraps it whole and Send is never cut off. */}
              <div className="ml-auto flex items-center gap-1">
                <UsageMeter usage={usage} rateLimits={rateLimits} />
                <DictationMic dictation={dictation} />
                {sendControls}
              </div>
            </div>
          )}
        </ComposerFrame>
      )}
      {studio.feedback}
    </div>
  );
}

/** A click on the compact bar outside its controls puts the caret at the end
 *  of the text box; WebKit would put a focused contenteditable's at its start.
 *  Clicks in the settings menu bubble here through its portal, and are left
 *  alone: taking focus from the menu would close it. */
function focusAtEnd(target: EventTarget, bar: HTMLElement) {
  if (!(target instanceof Element) || !bar.contains(target)) return;
  if (target.closest('button, input, [role="textbox"]')) return;
  focusTextBox(bar);
}
