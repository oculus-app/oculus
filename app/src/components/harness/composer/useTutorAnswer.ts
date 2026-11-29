import { useState } from "react";
import {
  DEFAULT_SURE,
  answerLock,
  answerMessage,
  answerNeeds,
  arrivesOpen,
  asksSure,
  isWritten,
  pickFor,
  waitsOnReply,
  writtenBody,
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
   *  picked option, or as the written answer itself. */
  answer: (thinking: string, extra?: SendOptions) => void;
  /** Sends one of the panel's own words, leaving the box as it is. */
  say: (word: AnswerWord) => void;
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
  thought,
  pasted,
  onSend,
}: {
  enabled: boolean;
  threadId: number | null;
  draftKey: string;
  running: boolean;
  /** A request's tray is up. */
  held: "approval" | "question" | null;
  /** The plain box holds thinking: words or a pasted card. */
  thought: boolean;
  /** The composer holds a pasted card. */
  pasted: boolean;
  /** The composer's send; a returned string is why it was refused. */
  onSend: (message: string, extra?: SendOptions) => unknown;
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

  if (!question || (out && pressed === question.since) || waitsOnReply(question, items, runs)) return null;
  const current = pickFor(stored, question);
  const open = current.open ?? arrivesOpen(question.kind);
  const pick = current.pick != null && current.pick <= question.options.length ? current.pick : null;
  const sure = current.sure ?? DEFAULT_SURE;
  const locked = answerLock({ held, running, queued, sending: out });
  const written = isWritten(question);
  const tab = current.tab ?? null;
  const drafts = current.written ?? NO_DRAFTS;
  const body = written ? writtenBody(question.parts, drafts) : "";
  const answering = open && !locked && (written ? tab !== "ask" : pick != null);
  const needs = answering
    ? answerNeeds({ thought: written ? !!body || pasted : thought, written })
    : null;

  const save = (change: Partial<TutorPick>) => {
    // Read afresh: two edits can land in one tick.
    const latest = pickFor(useDraftStore.getState().tutorPicks[draftKey], question);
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
      const now = pickFor(useDraftStore.getState().tutorPicks[draftKey], question).written ?? NO_DRAFTS;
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
