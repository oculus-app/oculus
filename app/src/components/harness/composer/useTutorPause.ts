import { useRunCommand } from "@/components/harness/composer/useRunCommand";
import { useSendGuard } from "@/components/harness/composer/useSendGuard";
import { useTutorMode } from "@/components/harness/composer/useTutorMode";
import { useThreadTutor } from "@/components/harness/tutor/useThreadTutor";
import {
  continueMessage,
  harnessSetTutorPaused,
  PAUSE_MESSAGE,
  pauseOffer,
  sendsEmpty,
  type HarnessItem,
  type PauseOffer,
  type SendOptions,
  type SessionMode,
} from "@/lib/harness";
import { useHarnessStore } from "@/stores/chat/harnessStore";

const NONE: HarnessItem[] = [];

export interface TutorPauseFlow extends PauseOffer {
  mode: SessionMode;
  /** The toggle's command is out. */
  busy: boolean;
  /** Why the toggle was refused. */
  refused: string | null;
  /** A run is going or something waits, so Continue sends nothing. */
  locked: boolean;
  toggle: () => void;
  /** Sends Continue, which lifts the pause; the box keeps its draft. */
  resume: () => void;
  /** Whether an empty box's Send asks at once. */
  sendsEmpty: (box: { empty: boolean; picked: boolean }) => boolean;
  /** Sends that empty message. */
  ask: () => void;
}

/** Pause to ask for the Chat page's composer (`PauseBar` draws it). */
export function useTutorPause({
  enabled,
  threadId,
  draftKey,
  running,
  asked,
  onSend,
}: {
  enabled: boolean;
  threadId: number | null;
  draftKey: string;
  running: boolean;
  /** A request waits on the student. */
  asked: boolean;
  /** The composer's send; a returned string is why it was refused. */
  onSend: (message: string, extra?: SendOptions) => unknown;
}): TutorPauseFlow {
  const id = enabled ? threadId : null;
  const items = useHarnessStore((s) => (id == null ? NONE : (s.items[id] ?? NONE)));
  const queued = useHarnessStore((s) => id != null && (s.queued[id]?.length ?? 0) > 0);
  const saved = useHarnessStore((s) => s.threads.find((t) => t.id === id)?.tutor_paused);
  const { mode } = useTutorMode(id, draftKey);
  // Rows borrowed from the outgoing thread tell no session of this one.
  const own = items[0]?.thread_id === id ? items : NONE;
  const { session } = useThreadTutor(id, own);
  const offer = pauseOffer(id == null ? "chat" : mode, saved, session);
  const command = useRunCommand();
  const { out, deliver } = useSendGuard(draftKey, { running, queued, items: own });
  const locked = running || queued || asked || out;
  const sessionMode: SessionMode = mode === "practice" ? "practice" : "learn";

  return {
    ...offer,
    mode: sessionMode,
    busy: command.pending,
    refused: command.error,
    locked,
    toggle: () => {
      if (id != null) void command.run(() => harnessSetTutorPaused(id, !offer.paused));
    },
    resume: () => {
      if (offer.paused && !locked) deliver(() => onSend(continueMessage(sessionMode), { liftPause: true }));
    },
    sendsEmpty: (box) => !out && sendsEmpty({ ...box, paused: offer.paused, running, queued, asked }),
    ask: () => deliver(() => onSend(PAUSE_MESSAGE)),
  };
}
