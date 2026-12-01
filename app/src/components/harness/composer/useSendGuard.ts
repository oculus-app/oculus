import { useEffect, useState } from "react";
import type { HarnessItem } from "@/lib/harness";

const lastAsked = (items: HarnessItem[]) => {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "user") return items[i].id;
  return 0;
};

/**
 * One send at a time for a button that sends: `out` from the press until the
 * message shows up in the thread (its row, a run or a queue entry) or is
 * refused, so a second press cannot send it twice. `key` is the chat's.
 */
export function useSendGuard(key: string, chat: { running: boolean; queued: boolean; items: HarnessItem[] }) {
  const [sending, setSending] = useState<{ key: string; after: number } | null>(null);
  const latest = lastAsked(chat.items);
  const { running, queued } = chat;
  useEffect(() => {
    if (sending && (running || queued || latest > sending.after)) setSending(null);
  }, [sending, running, queued, latest]);
  /** `send` resolves to why it was refused; `refused` then gives back what the
   *  press had taken. */
  const deliver = (send: () => unknown, refused?: () => void) => {
    setSending({ key, after: latest });
    const failed = () => {
      setSending(null);
      refused?.();
    };
    void Promise.resolve(send()).then((reason) => typeof reason === "string" && failed(), failed);
  };
  return { out: sending?.key === key, deliver };
}
