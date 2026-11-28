import {
  answerLock,
  answerMessage,
  answerNeeds,
  arrivesOpen,
  asksSure,
  pickFor,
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

/** The tutor's open question and everything the panel and the composer need
 *  to answer it; null when the panel shows none. */
export interface TutorAnswerFlow {
  question: TutorQuestion;
  open: boolean;
  pick: number | null;
  sure: number | null;
  /** Why no answer can be given now: the panel is read-only. */
  locked: string | null;
  /** A types card waits, so Hint and Show solution are off. */
  noHelp: boolean;
  /** An option is picked in an open, unlocked panel, so Send is an answer. */
  answering: boolean;
  /** What that answer still needs; while set, nothing is sent. */
  needs: string | null;
  setOpen: (open: boolean) => void;
  /** Picks an option; the picked one again clears it. */
  choose: (option: number) => void;
  setSure: (sure: number) => void;
  /** Sends the picked option with `thinking`, the message as prepared. */
  answer: (thinking: string, extra?: SendOptions) => void;
  /** Sends one of the panel's own words, leaving the box as it is. */
  say: (word: AnswerWord) => void;
}

/**
 * The answer flow behind `AnswerPanel`, for the Chat page's composer. The
 * question comes from the thread's rows; the pick, the slider and whether the
 * panel is open are kept per composer (`draftStore.tutorPicks`).
 */
export function useTutorAnswer({
  enabled,
  threadId,
  draftKey,
  running,
  held,
  thought,
  onSend,
}: {
  enabled: boolean;
  threadId: number | null;
  draftKey: string;
  running: boolean;
  /** A request's tray is up. */
  held: "approval" | "question" | null;
  /** The box holds thinking: words or a pasted card. */
  thought: boolean;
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

  if (!question) return null;
  const current = pickFor(stored, question);
  const open = current.open ?? arrivesOpen(question.kind);
  const pick = current.pick != null && current.pick <= question.options.length ? current.pick : null;
  const locked = answerLock({ held, running, queued, sending: out });
  const answering = open && !locked && pick != null;
  const needs = answering ? answerNeeds({ kind: question.kind, sure: current.sure, thought }) : null;

  const save = (change: Partial<TutorPick>) =>
    useDraftStore.getState().setTutorPick(draftKey, {
      ...current,
      // A streaming question's key changes as its reply commits.
      question: question.row < 0 ? null : question.since,
      ...change,
    });

  return {
    question,
    open,
    pick,
    sure: current.sure,
    locked,
    noHelp,
    answering,
    needs,
    setOpen: (next) => save({ open: next }),
    choose: (option) => {
      if (locked || option < 1 || option > question.options.length) return;
      save({ open: true, pick: option === pick ? null : option });
    },
    setSure: (sure) => {
      if (!locked) save({ sure });
    },
    answer: (thinking, extra) => {
      if (!answering || needs || pick == null) return;
      const message = answerMessage({
        id: question.id,
        said: { kind: "option", pick, text: question.options[pick - 1] },
        sure: asksSure(question.kind) ? current.sure : null,
        thinking,
      });
      // Sent, so a wrong practice attempt starts clean; a refusal gives it back.
      const before = { ...current, open };
      save({ pick: null, sure: null });
      deliver(
        () => onSend(message, extra),
        () => useDraftStore.getState().setTutorPick(draftKey, before),
      );
    },
    say: (kind) => {
      if (locked || (noHelp && kind !== "unknown")) return;
      deliver(() => onSend(answerMessage({ id: question.id, said: { kind }, sure: null, thinking: "" })));
    },
  };
}
