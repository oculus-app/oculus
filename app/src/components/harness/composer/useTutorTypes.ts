import { harnessSetTutorTypes, readTutorTypes, type TutorType } from "@/lib/harness";
import { startingTypes, useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useRunCommand } from "./useRunCommand";

/**
 * A chat's question types, empty for Suggested, and the control's pick. An
 * open chat's is saved with `harnessSetTutorTypes` from the next run on;
 * without a thread it is the new chat's (`draftKey` in `draftStore`). Either
 * way the pick is the one the next new chat starts with.
 */
export function useTutorTypes(threadId: number | null, draftKey: string) {
  const stored = useHarnessStore((s) => (threadId == null ? undefined : s.threads.find((t) => t.id === threadId)?.tutor_types));
  const starting = useDraftStore((s) => startingTypes(s, draftKey));
  const save = useRunCommand();
  const types = threadId == null ? starting : readTutorTypes(stored);
  const pick = (next: TutorType[]) => {
    const remember = useDraftStore.getState().setTutorTypes;
    if (threadId == null) return remember(draftKey, next);
    void save.run(() => harnessSetTutorTypes(threadId, next)).then((ok) => ok && remember(null, next));
  };
  return { types, busy: save.pending, refused: save.error, pick, clear: save.clear };
}
