import { create } from "zustand";
import {
  cutUncutLectures,
  getLectureCutState,
  type LectureCutEvent,
} from "@/lib/lectures/cut";

/**
 * Settings' cut of lectures downloaded before the app cut by itself
 * (`LectureCutRow`). Global because the queue outlives the Settings page:
 * `total` is what this session's run started with, so "n of N" survives
 * leaving and coming back. The queue itself lives in Rust.
 */
interface LectureCutStore {
  /** Downloaded lectures never cut; null until read. */
  uncut: number | null;
  /** Cutting now or waiting to, as Rust last said. */
  queued: number;
  /** The run's size: the most `queued` has been since it started. */
  total: number;
  /** Cuts in this run that failed; each is retried from its player. */
  failed: number;
  /** The button's invoke is in flight. */
  starting: boolean;
  error: string | null;
  load: () => Promise<void>;
  start: () => Promise<void>;
  onEvent: (event: LectureCutEvent) => void;
}

export const useLectureCuts = create<LectureCutStore>((set, get) => ({
  uncut: null,
  queued: 0,
  total: 0,
  failed: 0,
  starting: false,
  error: null,

  load: async () => {
    try {
      const state = await getLectureCutState();
      set((s) => ({
        uncut: state.uncut,
        queued: state.queued,
        total: Math.max(s.total, state.queued),
      }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  start: async () => {
    set({ starting: true, error: null, failed: 0, total: 0 });
    try {
      await cutUncutLectures();
      const state = await getLectureCutState();
      set({ uncut: state.uncut, queued: state.queued, total: state.queued });
    } catch (e) {
      set({ error: String(e) });
    } finally {
      set({ starting: false });
    }
  },

  onEvent: ({ status, queued }) => {
    set((s) => ({
      queued,
      total: Math.max(s.total, queued),
      failed: s.failed + (status === "error" ? 1 : 0),
    }));
    // The queue drained: what is left to cut is re-read, not guessed.
    if (queued === 0 && status !== "running") void get().load();
  },
}));
