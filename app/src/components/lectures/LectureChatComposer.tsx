import { useEffect, useRef, useState, type RefObject } from "react";
import { Camera, CameraSlash } from "@phosphor-icons/react";

import { useDictation } from "@/components/harness/dictation/useDictation";
import { DictationBar, DictationMic, DictationFeedback } from "@/components/harness/dictation/DictationControls";
import { SendControls } from "@/components/harness/composer/SendControls";
import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { ComposerEditor } from "@/components/harness/composer/editor/ComposerEditor";
import { placeCaretAtEnd } from "@/components/harness/composer/editor/focus";
import { ComposerMenu } from "@/components/harness/mentions/ComposerMenu";
import { useComposerTools } from "@/components/harness/composer/useComposerTools";
import { useComposerStash } from "@/components/harness/composer/useComposerStash";
import { useKeepFocus } from "@/components/harness/composer/useKeepFocus";
import { StashMenu } from "@/components/harness/composer/StashMenu";
import { usePromptHistory } from "@/hooks/agents/usePromptHistory";
import { noteUsedLanguages } from "@/components/code/languages/languageUse";
import { notePickedSkills } from "@/lib/harness/skills";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ModelPicker, type PickerProvider } from "@/components/harness/composer/ModelPicker";
import { InsertMenu } from "@/components/harness/composer/insert/InsertMenu";
import { UsageMeter } from "@/components/harness/composer/UsageMeter";
import { ThreadBanners } from "@/components/harness/composer/ThreadBanners";
import { ComposerFrame } from "@/components/harness/composer/ComposerFrame";
import { RequestTray } from "@/components/harness/composer/requestTray/RequestTray";
import { useRequestTray } from "@/components/harness/composer/requestTray/useRequestTray";
import { QuestionPanel } from "@/components/harness/composer/QuestionPanel";
import { QuestionEditor } from "@/components/harness/composer/QuestionEditor";
import { useQuestionComposer } from "@/components/harness/composer/useQuestionComposer";
import { PermissionModeControl } from "@/components/harness/composer/PermissionModeControl";
import { useRunControls } from "@/components/harness/composer/useRunControls";
import { useSendMode } from "@/components/harness/composer/useSendMode";
import { AttachmentStrip } from "@/components/harness/attachments/AttachmentStrip";
import { useAttachments } from "@/hooks/agents/useAttachments";
import {
  awaitsApproval,
  busyPlaceholder,
  enterKey,
  modClick,
  type DeliveryMode,
  type Provider,
  type RateWindow,
  type ThreadUsage,
} from "@/lib/harness";
import { isMac } from "@/lib/platform";
import { fmtClockSecs } from "@/lib/lectures/media";
import { cn } from "@/lib/utils";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useTabActive } from "@/components/tabs/TabContext";

/**
 * The moment's timestamp. Reads the playhead from a ref and re-renders only
 * itself, once a second, so no `currentTime` prop breaks `TranscriptPanel`'s memo.
 */
function MomentChip({
  atRef,
  on,
  onToggle,
}: {
  atRef: RefObject<number>;
  on: boolean;
  onToggle: () => void;
}) {
  const active = useTabActive();
  const [at, setAt] = useState(() => atRef.current);
  useEffect(() => {
    if (!active) return;
    setAt(atRef.current);
    const t = setInterval(() => setAt(atRef.current), 1000);
    return () => clearInterval(t);
  }, [atRef, active]);

  const Icon = on ? Camera : CameraSlash;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={on}
          onClick={onToggle}
          className={cn(
            "flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] tabular-nums transition-colors",
            on
              ? "bg-brand/12 text-brand hover:bg-brand/20"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Icon size={12} className="shrink-0" />
          {fmtClockSecs(at)}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        {on
          ? "Includes the current frame, the last minute of transcript and the chapter"
          : "Sending without the moment"}
      </TooltipContent>
    </Tooltip>
  );
}

/** The dock's empty box keeps its lecture framing and names the two menus. */
const LECTURE_PLACEHOLDER = "Ask about this lecture. @ files, / skills";

/**
 * The dock's composer — a sibling of `components/harness/composer/Composer.tsx`, not a
 * variant: the lecture fixes the subject and the agent already has the
 * recording folder (`docs/harness.md`), so there is no scope picker, and it adds
 * the moment instead. The `@` and `/` menu is the page composer's, `@` fixed
 * to the lecture's subject (`ComposerEditor`, `useComposerTools`), and so is
 * the + menu (`InsertMenu`). Attachments are shared outright
 * (`useAttachments`, `AttachmentStrip`).
 *
 * Enter sends, Shift+Enter breaks a line. While a turn runs, Enter steers or
 * queues as Settings → Chat says, ⌘↩ does the other and ⌘⇧↩ steers the
 * oldest waiting message (`useSendMode`, as Chat's), so stop and send sit
 * side by side; Stop holds the queue and, with the box empty, the main
 * button resumes it (`SendControls`). Unsent text lives in `draftStore`,
 * and so do long pastes, held as cards in the attachment strip.
 */
export function LectureChatComposer({
  draftKey,
  subjectId,
  providers,
  provider,
  locked,
  refused,
  switchFrom,
  usage,
  rateLimits,
  model,
  reasoning,
  running,
  atRef,
  moment,
  onMoment,
  restore,
  onProvider,
  onModel,
  onReasoning,
  onSend,
  onStop,
  onResume,
  onForceStop,
  dropRef,
  onDropping,
  threadId = null,
}: {
  /** Whose draft this box shows (`draftKey` in `stores/chat/draftStore.ts`). */
  draftKey: string;
  /** The lecture's subject, which `@` searches. */
  subjectId: number;
  providers: PickerProvider[];
  provider: Provider;
  /** The agents an open chat cannot move to (`useSwitchLock`); none for a new one. */
  locked?: (provider: Provider) => boolean;
  /** Rust's reason for refusing the last model pick (`pickStore`). */
  refused?: string | null;
  /** The agent the chat leaves with its next message (`pendingSwitch`). */
  switchFrom?: Provider | null;
  usage: ThreadUsage | null;
  rateLimits: RateWindow[];
  model: string | null;
  reasoning: string | null;
  running: boolean;
  /** The playhead, written by the player. Its identity never changes. */
  atRef: RefObject<number>;
  /** Whether the next message carries the moment. */
  moment: boolean;
  onMoment: (on: boolean) => void;
  /** Words a rewind handed back. Watched by `n`: the same text twice is still
   *  two restores. */
  restore?: { text: string; n: number } | null;
  onProvider: (p: Provider) => void;
  onModel: (m: string | null) => void;
  onReasoning: (level: string | null) => void;
  /** `mode`: how the message enters a running turn; none on an idle chat. */
  onSend: (text: string, mode?: DeliveryMode) => void;
  /** Stop the run the box showed (null: a turn the CLI started itself). */
  onStop: (runId: number | null) => Promise<void> | void;
  /** Lift the hold on the open thread's queue. */
  onResume?: () => Promise<void>;
  /** Kill what answers a run that ignored Stop (`stop_unresponsive`). */
  onForceStop?: (runId: number) => Promise<void>;
  /** A wider drop target than the box (the panel around it), which then
   *  draws its own overlay from `onDropping`. */
  dropRef?: RefObject<HTMLElement | null>;
  onDropping?: (over: boolean) => void;
  /** The open thread, whose notices (`ThreadBanners`) sit above the box. */
  threadId?: number | null;
}) {
  const text = useDraftStore((s) => s.drafts[draftKey] ?? "");
  const setDraft = useDraftStore((s) => s.setDraft);
  /** The language a code block opens with: the one last picked in this chat. */
  const language = useDraftStore((s) => s.codeLanguages[draftKey]) ?? "";
  const setLanguage = (tag: string) => useDraftStore.getState().setCodeLanguage(draftKey, tag);
  const ref = useRef<MentionInputHandle>(null);
  /** A waiting question's typed answer: its own editor, so attachments and
   *  the stash keep to the message while dictation reaches the answer. */
  const answerRef = useRef<MentionInputHandle>(null);
  const tools = useComposerTools({ subjectId, input: ref });
  const mentions = tools.menu;
  /** The drop target: the box and its attachment strip. */
  const wrapRef = useRef<HTMLDivElement>(null);
  /** Files pasted or dropped in, written as they arrive and chipped at the caret. */
  const att = useAttachments(dropRef ?? wrapRef, draftKey, { input: ref });
  useEffect(() => onDropping?.(att.dropping), [att.dropping, onDropping]);
  const history = usePromptHistory({ threadId, input: ref, text });
  const stash = useComposerStash({ input: ref, text, att });

  // A request waits on the student: a message sent now queues behind it.
  const asking = useHarnessStore((s) => threadId != null && awaitsApproval(s.requests[threadId]));
  // The oldest waiting approval is the tray on top of the box.
  const tray = useRequestTray(threadId);
  // A question waits, once no approval does (an approval outranks it, as in
  // the sidebar): the box is its typed answer, and Enter answers it.
  const asked = useQuestionComposer(threadId, draftKey);
  const question = tray ? null : asked;
  const frameRef = useRef<HTMLDivElement>(null);
  /** "Something else" in the question tray: the typed answer, caret at its end. */
  const focusAnswer = () => {
    const box = frameRef.current?.querySelector<HTMLElement>('[role="textbox"]');
    if (box) placeCaretAtEnd(box);
  };

  /** Whether there is a message at all: words, pastes, pictures. */
  const ready = text.trim().length > 0 || att.items.length > 0 || att.texts.length > 0;
  const mode = useSendMode({ threadId, running, text });
  const controls = useRunControls({
    threadId,
    running,
    hasDraft: ready,
    ready,
    writing: att.writing,
    action: mode.shown,
    onStop,
    onResume,
  });

  // Put back before anything already typed, because it was typed first; its
  // pasted blocks go back to being cards.
  const takeBackRef = useRef(att.takeBack);
  takeBackRef.current = att.takeBack;
  useEffect(() => {
    if (!restore) return;
    const rest = takeBackRef.current(restore.text);
    if (rest) ref.current?.prepend(rest);
  }, [restore]);

  /** A text card's words back into the box, after what is typed. */
  const putBack = (pasted: string) => ref.current?.append(pasted);

  const dictation = useDictation(draftKey, (transcript) => (answerRef.current ?? ref.current)?.append(transcript));

  // While a file is still being written the box is kept as it was. `flip`:
  // ⌘ was held, the opposite of the chat's follow-up behaviour.
  const keepFocus = useKeepFocus(wrapRef, draftKey);
  const send = async (flip: boolean, clicked = false) => {
    if (dictation.busy) return;
    const message = await att.prepare(text);
    if (message == null) return;

    notePickedSkills(message, ref.current?.pickedSkills() ?? []);
    noteUsedLanguages(message);
    // The student is typing in the box (or pressed its Send): they stay there,
    // even when the send starts a thread and the box is replaced for it.
    const stay = clicked || !!wrapRef.current?.contains(document.activeElement);
    ref.current?.clear(stay);
    if (stay && threadId == null) keepFocus();
    mentions.close();
    // Rust re-checks the mode against the turn as it is when the send lands.
    onSend(message, mode.modeFor(flip));
  };

  return (
    <div ref={wrapRef} className="flex flex-col gap-1.5">
      {/* Portals out and positions itself at the caret. */}
      <ComposerMenu {...mentions.menu} />
      <DictationFeedback dictation={dictation} />
      {att.error && <div className="px-0.5 text-[11px] text-destructive">{att.error}</div>}
      {(controls.error ?? mode.error) && (
        <div className="px-0.5 text-[11px] text-destructive">{controls.error ?? mode.error}</div>
      )}
      {/* The open picker shows its own refusal; once it closes, the box does. */}
      {refused && !tools.modelOpen && (
        <div role="alert" className="px-0.5 text-[11px] text-destructive">{refused}</div>
      )}
      <ThreadBanners
        threadId={threadId}
        provider={provider}
        rateLimits={rateLimits}
        onResume={onResume}
        onForceStop={onForceStop}
      />
      {stash.menu.entries.length > 0 && (
        <div className="flex justify-end px-0.5">
          <StashMenu {...stash.menu} />
        </div>
      )}

      <ComposerFrame
        ref={frameRef}
        radius="rounded-lg"
        className="flex flex-col gap-2 px-2 py-2"
        // Drag-over styling in focus's vocabulary, like the page composer.
        dropping={att.dropping && !dropRef}
        tray={question ? <QuestionPanel flow={question} onOther={focusAnswer} /> : tray ? <RequestTray tray={tray} /> : null}
        stacked={!question && (tray?.count ?? 0) > 1}
      >
        {question ? (
          <QuestionEditor flow={question} inputRef={answerRef} />
        ) : (
          <>
            <AttachmentStrip
              items={att.items}
              onDetach={att.detach}
              confirming={att.confirming}
              onConfirmDetach={att.confirmDetach}
              onCancelDetach={att.cancelDetach}
              texts={att.texts}
              onEditText={att.editText}
              onDetachText={att.detachText}
              onPutBack={putBack}
              subjectId={subjectId}
              compact
            />
            {/* Keyed: the editor reads its text once, at mount. */}
            <ComposerEditor
              key={draftKey}
              ref={ref}
              initialText={text}
              skills={tools.skillNames}
              onEdit={(next, caret, masked, _skills, anchor) => {
                setDraft(draftKey, next);
                mentions.track(next, caret, masked, anchor);
              }}
              language={language}
              onLanguage={setLanguage}
              onFiles={att.attach}
              onPasteText={att.attachText}
              onBlur={mentions.close}
              onKeyDown={(e) => {
                // The menu's claimed keys come back prevented, so a pick never sends.
                mentions.keyDown(e);
                if (e.defaultPrevented) return;
                // An empty box's Enter and Escape answer the waiting approval.
                if (tray?.press(e, e.nativeEvent.isComposing, { focus: "editor", draftEmpty: !ready, menuOpen: mentions.shown })) {
                  e.preventDefault();
                  return;
                }
                stash.keyDown(e);
                history.keyDown(e);
                if (e.defaultPrevented) return;
                const action = enterKey(e, false, isMac, e.inCode);
                if (action) e.preventDefault();
                if (action === "send" || action === "flip") void send(action === "flip");
                if (action === "steer-oldest") mode.steerOldest();
              }}
              placeholder={
                asking || running
                  ? busyPlaceholder({ approval: asking ? (tray?.request.provider ?? provider) : null, plain: mode.plain, steer: mode.steer, compact: true })
                  : LECTURE_PLACEHOLDER
              }
            />
          </>
        )}
        {dictation.busy ? <DictationBar dictation={dictation} /> : <div className="flex items-center gap-1">
          <InsertMenu
            className="-ml-1"
            editor={() => (question ? answerRef.current : ref.current)}
            canType={!question || question.question.allowsTypedAnswer}
            onFiles={question ? undefined : att.attach}
            language={language}
            why={language ? "last" : null}
            onLanguage={setLanguage}
          />
          <ModelPicker
            className="min-w-0"
            providers={providers}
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
          <PermissionModeControl threadId={threadId ?? null} provider={provider} />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <UsageMeter usage={usage} rateLimits={rateLimits} />
            <MomentChip atRef={atRef} on={moment} onToggle={() => onMoment(!moment)} />
            <DictationMic dictation={dictation} />
            <SendControls stop={controls.stop}
              send={question ? { kind: "send", label: question.primaryLabel, disabled: !question.ready || question.busy } : controls.send}
              onStop={controls.stopNow} onSend={question ? question.primary : (e) => void send(modClick(e, isMac), true)} onResume={controls.resumeNow} />
          </div>
        </div>}
      </ComposerFrame>
    </div>
  );
}
