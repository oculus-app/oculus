import { harnessSetTutorMode, type TutorMode } from "@/lib/harness";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useRunCommand } from "./useRunCommand";

/**
 * A chat's tutor mode and the command that changes it, for the composer's
 * control and the new chat's cards. An open chat's pick is saved with
 * `harnessSetTutorMode` from the next run on. Without a thread it is the new
 * chat's (`draftKey` in `draftStore`), sent with its first message.
 */
export function useTutorMode(threadId: number | null, draftKey: string) {
  const stored = useHarnessStore((s) => (threadId == null ? undefined : s.threads.find((t) => t.id === threadId)?.tutor_mode));
  const starting = useDraftStore((s) => s.tutorModes[draftKey]);
  const save = useRunCommand();
  const mode: TutorMode = (threadId == null ? starting : stored) ?? "chat";
  /** Save `next`; `done` runs once it is the chat's mode (at once when it already is). */
  const pick = (next: TutorMode, done?: () => void) => {
    if (threadId == null) {
      useDraftStore.getState().setTutorMode(draftKey, next);
      return done?.();
    }
    if (next === mode) return done?.();
    void save.run(() => harnessSetTutorMode(threadId, next)).then((ok) => ok && done?.());
  };
  return { mode, busy: save.pending, refused: save.error, pick, clear: save.clear };
}
