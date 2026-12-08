import { create } from "zustand";
import { getSetting, setSetting } from "@/lib/db";

/** "Sync automatically": `off`, else on. */
export const AUTO_SYNC_KEY = "calendar.autoSync";
/** When the last calendar sync finished, in epoch ms. */
export const LAST_SYNCED_KEY = "calendar.lastSyncedAt";

/**
 * The calendar sync's state (`lib/planning/calendar/sync/`): whether one runs,
 * when the last finished and how, and the "Sync automatically" switch, which
 * the triggers read each time they fire. docs/calendar.md, "When calendars sync".
 */
interface CalendarSyncState {
  /** A run is in flight or queued. */
  syncing: boolean;
  /** When the last run finished, failed or not; kept in `settings`. */
  lastSyncedAt: number | null;
  /** The last run's first failure; null after a run with none. */
  error: string | null;
  /** When the last run that refreshed calendar links finished, this session. */
  linksSyncedAt: number | null;
  autoSync: boolean;
  loaded: boolean;
  load: () => Promise<void>;
  setAutoSync: (on: boolean) => Promise<void>;
  setSyncing: (syncing: boolean) => void;
  finished: (run: { at: number; links: boolean; failures: readonly string[] }) => Promise<void>;
}

export const useCalendarSyncStore = create<CalendarSyncState>((set) => ({
  syncing: false,
  lastSyncedAt: null,
  error: null,
  linksSyncedAt: null,
  autoSync: true,
  loaded: false,
  load: async () => {
    const [auto, last] = await Promise.all([getSetting(AUTO_SYNC_KEY), getSetting(LAST_SYNCED_KEY)]);
    const saved = last == null ? NaN : Number(last);
    set((s) => ({
      autoSync: auto !== "off",
      // A run that finished while this read was out is newer.
      lastSyncedAt: s.lastSyncedAt ?? (Number.isFinite(saved) ? saved : null),
      loaded: true,
    }));
  },
  setAutoSync: async (on) => {
    set({ autoSync: on });
    await setSetting(AUTO_SYNC_KEY, on ? "on" : "off");
  },
  setSyncing: (syncing) => set({ syncing }),
  finished: async ({ at, links, failures }) => {
    set((s) => ({ lastSyncedAt: at, error: failures[0] ?? null, linksSyncedAt: links ? at : s.linksSyncedAt }));
    await setSetting(LAST_SYNCED_KEY, String(at)).catch((e) => console.error("saving the calendar sync time failed", e));
  },
}));
