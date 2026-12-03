import { useEffect } from "react";
import { useSteerKind } from "@/hooks/agents/useSteerKind";
import { deliveryMode, harnessSteerQueued, isSlashCommand, sendAction, type DeliveryMode, type SendAction } from "@/lib/harness";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useRunCommand } from "./useRunCommand";

/**
 * The composer's send mode for `threadId` while its agent works: what the
 * draft `text` would do now (`shown`: steer where the turn can take it,
 * else queue), the mode a send carries (`mode`), and ⌘⇧↩'s steer of the
 * oldest waiting message, whose refusal is `error`.
 */
export function useSendMode({ threadId, running, text }: { threadId: number | null; running: boolean; text: string }) {
  const steer = useSteerKind(threadId);
  const shown: SendAction = sendAction({ running, steer, command: isSlashCommand(text) });
  const oldest = useHarnessStore((s) => (threadId == null ? null : (s.queued[threadId]?.[0]?.id ?? null)));
  const steerOldest = useRunCommand();
  const { clear } = steerOldest;
  useEffect(() => clear(), [threadId, running, clear]);
  return {
    steer,
    shown,
    /** What Enter does with an empty box's next message: the hint's subject. */
    plain: sendAction({ running, steer, command: false }),
    mode: deliveryMode(shown) as DeliveryMode | undefined,
    /** ⌘⇧↩: the oldest waiting message into the turn, where it can go. */
    steerOldest: () => {
      if (threadId == null || oldest == null || steer == null) return;
      void steerOldest.run(() => harnessSteerQueued(threadId, oldest));
    },
    error: steerOldest.error ? `Couldn't send it now: ${steerOldest.error}` : null,
  };
}
