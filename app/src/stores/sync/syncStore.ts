import { create } from "zustand";
import { applySyncEvents, waiting, type SyncEvent } from "./syncRows";

export type { SyncEvent } from "./syncRows";

/** A `scrape-progress` payload: one subject's phase and that phase's items
 *  (0/0 while the phase has no count). */
export interface SyncProgress {
  done: number;
  total: number;
  course?: string;
  phase?: string;
  label?: string;
}

export type SubjectSyncState = "waiting" | "running" | "done" | "failed";

/** One subject of the run, as its events left it. */
export interface SubjectProgress {
  code: string;
  phase: string | null;
  /** The phase's items; `total` 0 when the phase has no count. */
  done: number;
  total: number;
  label: string;
  state: SubjectSyncState;
  /** Order of its first event, so the longest running is the lowest. */
  started: number | null;
}

/** The run's subjects: completed of total. */
export interface SyncCount {
  done: number;
  total: number;
}

/** How the run the rows describe ended. */
export type SyncEnd = "complete" | "cancelled" | "expired" | "failed";

interface SyncSubjectRef {
  id: number;
  code: string;
}

export interface SyncState {
  /** True from sync start until scrape-complete/error. */
  scraping: boolean;
  /** Active `sync_runs` row id. */
  runId: number | null;
  /** The active run's subjects, read at scrape-complete. */
  subjects: SyncSubjectRef[];
  /** Bumped on each completion; subscribe to reload. */
  completedAt: number;
  lastResult: { count: number; cancelled: boolean } | null;
  error: string | null;

  /** The run the rows describe: the running one, else the last one seen,
   *  until the next begins. */
  rowsRunId: number | null;
  count: SyncCount | null;
  /** Subject codes in the run's order (current term first). */
  order: string[];
  rows: Record<string, SubjectProgress>;
  /** The subject running longest: the one-line forms' detail. */
  lead: string | null;
  /** Set while running when Canvas's session died; `ended` says it after. */
  expired: boolean;
  ended: SyncEnd | null;
  /** Next `started` stamp. */
  seq: number;

  begin: (runId: number, subjects: SyncSubjectRef[]) => void;
  apply: (events: SyncEvent[]) => void;
  setRunId: (id: number | null) => void;
  expire: () => void;
  complete: (count: number, cancelled: boolean) => void;
  fail: (msg: string) => void;
}

const FLUSH_MS = 100;
let pending: SyncEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/** Queue one run event; queued events land in one store update every
 *  ~100 ms, so four subjects' events never re-render per event. A timer, not
 *  an animation frame, which a hidden window never fires. */
export function queueSyncEvent(event: SyncEvent): void {
  pending.push(event);
  timer ??= setTimeout(flushSyncEvents, FLUSH_MS);
}

/** Apply every queued event now. */
export function flushSyncEvents(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (pending.length === 0) return;
  const events = pending;
  pending = [];
  useSyncStore.getState().apply(events);
}

function dropPending(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = [];
}

export const useSyncStore = create<SyncState>((set) => ({
  scraping: false,
  runId: null,
  subjects: [],
  completedAt: 0,
  lastResult: null,
  error: null,
  rowsRunId: null,
  count: null,
  order: [],
  rows: {},
  lead: null,
  expired: false,
  ended: null,
  seq: 0,

  begin: (runId, subjects) => {
    dropPending();
    const order = [...new Set(subjects.map((s) => s.code))];
    set({
      scraping: true, runId, subjects, error: null,
      rowsRunId: runId, count: { done: 0, total: order.length }, order,
      rows: Object.fromEntries(order.map((code) => [code, waiting(code)])),
      lead: null, expired: false, ended: null, seq: 0,
    });
  },
  apply: (events) => set((s) => applySyncEvents(s, events)),
  setRunId: (id) => set({ runId: id }),
  expire: () => set({ expired: true }),
  complete: (count, cancelled) => {
    flushSyncEvents();
    set((s) => ({
      scraping: false, runId: null, subjects: [], lead: null,
      ended: s.expired ? "expired" : cancelled ? "cancelled" : "complete",
      lastResult: { count, cancelled }, completedAt: s.completedAt + 1,
    }));
  },
  fail: (msg) => {
    flushSyncEvents();
    set((s) => ({
      scraping: false, runId: null, subjects: [], lead: null, error: msg,
      ended: s.expired ? "expired" : "failed", completedAt: s.completedAt + 1,
    }));
  },
}));

/** The run's subject count alone, for a summary. */
export const useSyncCount = () => useSyncStore((s) => s.count);
/** One subject's row; re-renders only when that row changes. */
export const useSubjectProgress = (code: string) => useSyncStore((s) => s.rows[code] ?? null);
/** The lead subject's row while a run is going. */
export const useSyncLead = () => useSyncStore((s) => (s.lead ? (s.rows[s.lead] ?? null) : null));
