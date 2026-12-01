import { pickFor, type TutorQuestion } from "@/lib/harness";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useTutorCards, useTutorDock, useTutorThread } from "./context";

/**
 * The open question's pick, made on its own card. Only on a surface whose
 * composer answers (`TutorDockContext`), and only for the question that is
 * open; null otherwise, where the card is read-only. The pick is the
 * composer's (`draftStore.tutorPicks`), so the tray and the card agree.
 */
export function useCardPick(question: TutorQuestion): { pick: number | null; locked: boolean; choose: (option: number) => void } | null {
  const dock = useTutorDock();
  const cards = useTutorCards();
  const thread = useTutorThread();
  const stored = useDraftStore((s) => (dock ? s.tutorPicks[dock.draftKey] : undefined));
  const queued = useHarnessStore((s) => thread != null && (s.queued[thread.id]?.length ?? 0) > 0);
  if (!dock || cards.open?.since !== question.since) return null;
  const kept = pickFor(stored, question);
  const pick = kept.pick != null && kept.pick <= question.options.length ? kept.pick : null;
  const locked = !!thread?.running || queued;
  return {
    pick,
    locked,
    choose: (option) => {
      if (locked) return;
      useDraftStore.getState().setTutorPick(dock.draftKey, {
        ...kept,
        question: question.row < 0 ? null : question.since,
        open: true,
        pick: option === pick ? null : option,
      });
      dock.focusBox();
    },
  };
}
