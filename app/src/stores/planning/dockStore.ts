import { create } from "zustand";
import { getThreadsByIds } from "@/lib/harness/reads";
import type { HarnessThread } from "@/lib/harness/types";
import { isBox, type Box } from "@/lib/ui/floatingBox";

/** Where the student left the open panel, for the whole Tasks section. */
const BOX_KEY = "oculus-tasks-dock-box";
/** The threads the dock started, newest first. */
const THREADS_KEY = "oculus-tasks-dock-threads";
/** How many of them the switcher lists. */
export const DOCK_THREADS_KEPT = 12;

/**
 * The Tasks section's chat dock (`components/projects/dock/`): which panes
 * have their panel open, the thread it is on for this session, the threads
 * it started, and the box the panel was left at. docs/projects.md, "The chat
 * dock".
 */
interface DockState {
  /** Panes (a tab's main pane id) whose panel is open. */
  open: Readonly<Record<number, true>>;
  /** The thread every pane's dock shows; null until a send starts one, or
   *  after New. */
  threadId: number | null;
  /** The threads the dock started, newest first, at most `DOCK_THREADS_KEPT`. */
  threads: number[];
  /** Null is the default box. */
  box: Box | null;
  /** Applied cards whose row marks are spent, by id with the `updated_at`
   *  they were settled at (`components/projects/dock/pendingChange.ts`). */
  settled: Readonly<Record<string, string>>;
  setOpen: (pane: number, open: boolean) => void;
  /** Switch to one of `threads`, or to a new chat (null). */
  setThread: (id: number | null) => void;
  /** A send from the dock created `id`: the dock is on it, listed first. */
  started: (id: number) => void;
  /** Drop listed threads that no longer exist, and the open one with them;
   *  resolves to the rows of those that do. */
  prune: () => Promise<HarnessThread[]>;
  setBox: (box: Box | null) => void;
  /** The next send or a minimise: these applied cards' marks go. */
  settle: (cards: Readonly<Record<string, string>>) => void;
}

/** `list` with `id` first and nothing past the cap. */
export const recordThread = (list: readonly number[], id: number): number[] =>
  [id, ...list.filter((t) => t !== id)].slice(0, DOCK_THREADS_KEPT);

function stored<T>(key: string, valid: (v: unknown) => v is T, fallback: T): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return valid(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The live dock still has it; only the next launch forgets.
  }
}

const isIds = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n));

/** A dock store reading threads through `read` (the database's, in the app). */
export const createDockStore = (read: (ids: number[]) => Promise<HarnessThread[]> = getThreadsByIds) =>
  create<DockState>((set, get) => ({
    open: {},
    threadId: null,
    threads: stored(THREADS_KEY, isIds, []).slice(0, DOCK_THREADS_KEPT),
    box: stored(BOX_KEY, isBox, null),
    settled: {},
    setOpen: (pane, open) =>
      set((s) => {
        if (!!s.open[pane] === open) return s;
        const next = { ...s.open };
        if (open) next[pane] = true;
        else delete next[pane];
        return { open: next };
      }),
    setThread: (threadId) => set({ threadId }),
    started: (id) => {
      const threads = recordThread(get().threads, id);
      write(THREADS_KEY, threads);
      set({ threadId: id, threads });
    },
    prune: async () => {
      const asked = get().threads;
      if (!asked.length) return [];
      const rows = await read(asked);
      const alive = new Set(rows.map((t) => t.id));
      set((s) => {
        // Only what this read asked about: a thread started meanwhile stays.
        const threads = s.threads.filter((id) => alive.has(id) || !asked.includes(id));
        if (threads.length === s.threads.length) return s;
        write(THREADS_KEY, threads);
        const gone = s.threadId != null && asked.includes(s.threadId) && !alive.has(s.threadId);
        return { threads, threadId: gone ? null : s.threadId };
      });
      return rows;
    },
    setBox: (box) => {
      write(BOX_KEY, box);
      set({ box });
    },
    settle: (cards) =>
      set((s) => (Object.entries(cards).every(([id, at]) => s.settled[id] === at) ? s : { settled: { ...s.settled, ...cards } })),
  }));

export const useDockStore = createDockStore();
