import { useEffect, useMemo } from "react";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useProposalStore } from "@/stores/chat/proposalStore";
import { useDockStore } from "@/stores/planning/dockStore";
import { appliedCards, cardWaiting, pendingChange, type MarkedTask, type PendingChange } from "./pendingChange";

/** The mark a card in the dock's thread puts on `task`; only that thread's
 *  cards count, never another chat's. */
export function usePendingChange(task: MarkedTask): PendingChange | null {
  const thread = useDockStore((s) => s.threadId);
  const settled = useDockStore((s) => s.settled);
  // A string, so a store change that leaves this row's mark alone skips its render.
  const key = useProposalStore((s) => (thread == null ? "null" : JSON.stringify(pendingChange(s.rows, s.drafts, thread, settled, task))));
  return useMemo(() => JSON.parse(key) as PendingChange | null, [key]);
}

/** Whether a card waits in the dock's thread. */
export function useCardWaiting(): boolean {
  const thread = useDockStore((s) => s.threadId);
  return useProposalStore((s) => cardWaiting(s.rows, thread));
}

/** Spend the applied marks of the dock's thread: a minimise or a send. */
export function settleMarks(): void {
  const { threadId, settle } = useDockStore.getState();
  settle(appliedCards(useProposalStore.getState().rows, threadId));
}

/** Settle the marks when the dock's thread starts a turn: the next send,
 *  from the dock or from Chat. */
export function useSettleOnSend(): void {
  useEffect(
    () =>
      useHarnessStore.subscribe((s, prev) => {
        const id = useDockStore.getState().threadId;
        if (id != null && s.live[id]?.running && !prev.live[id]?.running) settleMarks();
      }),
    [],
  );
}
