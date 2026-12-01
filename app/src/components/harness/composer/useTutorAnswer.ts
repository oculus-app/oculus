import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_SURE,
  answerLock,
  answerMessage,
  answerNeeds,
  asksSure,
  isWritten,
  lostAnswer,
  pickFor,
  waitsOnReply,
  writeCode,
  writtenBody,
  writtenDrafts,
  type AnswerSaid,
  type AnswerTab,
  type AnswerWord,
  type HarnessItem,
  type SendOptions,
  type TutorPick,
  type TutorQuestion,
} from "@/lib/harness";
import { useSendGuard } from "@/components/harness/composer/useSendGuard";
import { useDockedQuestion, useThreadTutor, useTypesWaiting } from "@/components/harness/tutor/useThreadTutor";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";

const NONE: HarnessItem[] = [];
const NO_DRAFTS: string[] = [];

/** The tutor's open question and everything the panel and the composer need
 *  to answer it; null when the panel shows none. */
export interface TutorAnswerFlow {
  question: TutorQuestion;
  open: boolean;
  pick: number | null;
  /** How sure they say they are; the slider rests on `DEFAULT_SURE`. */
  sure: number;
  /** Why no answer can be given now: the panel is read-only. */
  locked: string | null;
  /** A types card waits, so Hint and Show solution are off. */
  noHelp: boolean;
  /** Send is an answer: in an open, unlocked panel an option is picked, or a
   *  written question's Answer tab is up. */
  answering: boolean;
  /** What that answer still needs; while set, nothing is sent. */
  needs: string | null;
  /** The last answer's run stopped before it was marked: it is back in the
   *  panel to send again. */
  unmarked: boolean;
  /** The question takes a written answer. */
  written: boolean;
  /** Its switch as last set; null is Answer. */
  tab: AnswerTab | null;
  /** The written answer's drafts, one per part. */
  drafts: string[];
  /** The written answer as the message will hold it. */
  body: string;
  setOpen: (open: boolean) => void;
  /** Picks an option; the picked one again clears it. */
  choose: (option: number) => void;
  setSure: (sure: number) => void;
  setTab: (tab: AnswerTab) => void;
  setDraft: (part: number, draft: string) => void;
  /** Sends the answer with `thinking`, the message as prepared: beside the
   *  picked option, where it may be empty, or as the written answer itself. */
  answer: (thinking: string, extra?: SendOptions) => void;
  /** Sends one of the panel's own words, leaving the box as it is. */
  say: (word: AnswerWord) => void;
}

/** `own` with an unmarked answer handed back, once: the pick and How sure, or
 *  a written answer's boxes. Unchanged where it already was, or none is lost. */
function withLost(own: TutorPick, lost: ReturnType<typeof lostAnswer>, question: TutorQuestion): TutorPick {
  if (!lost || own.restored === lost.item) return own;
  const { said, sure, thinking } = lost.answer;
  return {
    ...own,
    open: true,
    pick: said.kind === "option" ? said.pick : null,
    sure,
    written: said.kind === "written" ? writtenDrafts(thinking, question.parts) : own.written,
    restored: lost.item,
  };
}

/**
 * The answer flow behind `AnswerPanel`, for the Chat page's composer. The
 * question comes from the thread's rows; the pick, the slider, a written
 * answer and whether the panel is open are kept per composer
 * (`draftStore.tutorPicks`).
 */
export function useTutorAnswer({
  enabled,
  threadId,
  draftKey,
  running,
  held,
  pasted,
  onSend,
  onTakeBack,
}: {
  enabled: boolean;
  threadId: number | null;
  draftKey: string;
  running: boolean;
  /** A request's tray is up. */
  held: "approval" | "question" | null;
  /** The composer holds a pasted card. */
  pasted: boolean;
  /** The composer's send; a returned string is why it was refused. */
  onSend: (message: string, extra?: SendOptions) => unknown;
  /** Puts the words typed with an unmarked pick back in the message box. */
  onTakeBack: (words: string) => void;
}): TutorAnswerFlow | null {
  const id = enabled ? threadId : null;
  const items = useHarnessStore((s) => (id == null ? NONE : (s.items[id] ?? NONE)));
  const queued = useHarnessStore((s) => id != null && (s.queued[id]?.length ?? 0) > 0);
  const fold = useThreadTutor(id, items);
  const question = useDockedQuestion(id, fold);
  const noHelp = useTypesWaiting(id, fold);
  const stored = useDraftStore((s) => s.tutorPicks[draftKey]);
  const { out, deliver } = useSendGuard(draftKey, { running, queued, items });
  const runs = useHarnessStore((s) => (id == null ? undefined : s.runs[id]));
  /** The question the press still going out answered (`since`). */
  const [pressed, setPressed] = useState<string | null>(null);

  const lost = question ? lostAnswer(question, items, runs) : null;
  const lostItem = lost?.item;
  const takeBack = useRef(onTakeBack);
  takeBack.current = onTakeBack;
  // Written to the store, so the card in the reply shows the pick too; the
  // words sent with a pick go back to the box, once (`restored`).
  useEffect(() => {
    if (!question || !lost) return;
    const drafts = useDraftStore.getState();
    const own = pickFor(drafts.tutorPicks[draftKey], question);
    if (own.restored === lost.item) return;
    drafts.setTutorPick(draftKey, withLost(own, lost, question));
    const { said, thinking } = lost.answer;
    if (said.kind !== "written" && thinking) takeBack.current(thinking);
  }, [lostItem, question?.since, draftKey]);

  if (!question || (out && pressed === question.since) || waitsOnReply(question, items, runs)) return null;
  const kept = (from: TutorPick | undefined) => withLost(pickFor(from, question), lost, question);
  const current = kept(stored);
  // Nothing of the question is hidden: it is on its card in the reply.
  const open = true;
  const pick = current.pick != null && current.pick <= question.options.length ? current.pick : null;
  const sure = current.sure ?? DEFAULT_SURE;
  const locked = answerLock({ held, running, queued, sending: out });
  const written = isWritten(question);
  const tab = current.tab ?? null;
  // A code question's box opens as code, in the question's language.
  const blank = question.type === "code" ? [writeCode(question.language, "")] : NO_DRAFTS;
  const drafts = current.written?.length ? current.written : blank;
  const body = written ? writtenBody(question.parts, drafts) : "";
  const answering = open && !locked && (written ? tab !== "ask" : pick != null);
  const needs = answering ? answerNeeds({ written, words: !!body || pasted }) : null;

  const save = (change: Partial<TutorPick>) => {
    // Read afresh: two edits can land in one tick.
    const latest = kept(useDraftStore.getState().tutorPicks[draftKey]);
    useDraftStore.getState().setTutorPick(draftKey, {
      ...latest,
      // A streaming question's key changes as its reply commits.
      question: question.row < 0 ? null : question.since,
      ...change,
    });
  };

  return {
    question,
    open,
    pick,
    sure,
    locked,
    noHelp,
    answering,
    needs,
    unmarked: !!lost,
    written,
    tab,
    drafts,
    body,
    setOpen: (next) => save({ open: next }),
    choose: (option) => {
      if (locked || option < 1 || option > question.options.length) return;
      save({ open: true, pick: option === pick ? null : option });
    },
    setSure: (sure) => {
      if (!locked) save({ sure });
    },
    setTab: (next) => save({ tab: next }),
    setDraft: (part, draft) => {
      const typed = kept(useDraftStore.getState().tutorPicks[draftKey]).written;
      const now = typed?.length ? typed : blank;
      const length = Math.max(question.parts.length, 1, now.length);
      save({ written: Array.from({ length }, (_, i) => (i === part ? draft : (now[i] ?? ""))) });
    },
    answer: (thinking, extra) => {
      if (!answering || needs) return;
      let said: AnswerSaid;
      if (written) said = { kind: "written" };
      else if (pick != null) said = { kind: "option", pick, text: question.options[pick - 1] };
      else return;
      const message = answerMessage({ id: question.id, said, sure: asksSure(question.kind) ? sure : null, thinking });
      // Sent, so a wrong practice attempt starts clean; a refusal gives it back.
      const before = { ...current, open };
      save({ pick: null, sure: null, written: [] });
      setPressed(question.since);
      deliver(
        () => onSend(message, extra),
        () => useDraftStore.getState().setTutorPick(draftKey, before),
      );
    },
    say: (kind) => {
      if (locked || (noHelp && kind !== "unknown")) return;
      // A hint leaves the question where it is.
      setPressed(kind === "hint" ? null : question.since);
      deliver(() => onSend(answerMessage({ id: question.id, said: { kind }, sure: null, thinking: "" })));
    },
  };
}
