import { create } from "zustand";

import { getThreadSources } from "@/lib/db/sources";
import type { ChatSources } from "@/lib/harness/types";

interface SourcesState {
  /** Each read chat's saved sources; a chat not yet read has no entry. */
  byThread: Record<number, ChatSources>;
  /** The sources Rust saved (`sources` events), or a pick on its way there. */
  set: (threadId: number, sources: ChatSources) => void;
  /** Read a chat's sources again: a Drive move rewrites saved folder paths. */
  load: (threadId: number) => Promise<void>;
}

/** Counts each chat's writes, so a read that started before one is dropped. */
const written = new Map<number, number>();
const stamp = (threadId: number) => {
  const next = (written.get(threadId) ?? 0) + 1;
  written.set(threadId, next);
  return next;
};

/** Open chats' study sources, shared by every composer showing them. A new
 *  chat's are its draft's (`draftStore`). */
export function createSourcesStore(read: (threadId: number) => Promise<ChatSources>) {
  return create<SourcesState>((set) => ({
    byThread: {},
    set: (threadId, sources) => {
      stamp(threadId);
      set((s) => ({ byThread: { ...s.byThread, [threadId]: sources } }));
    },
    load: async (threadId) => {
      const mine = stamp(threadId);
      try {
        const sources = await read(threadId);
        if (written.get(threadId) === mine) set((s) => ({ byThread: { ...s.byThread, [threadId]: sources } }));
      } catch (e) {
        console.error("read chat sources failed", e);
      }
    },
  }));
}

export const useSourcesStore = createSourcesStore(getThreadSources);
