import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  MAC_CALENDAR_CHANGED_EVENT,
  autoSyncCalendars,
  macExportActivity,
  startAutoSync,
  useCalendarSyncStore,
  type AutoSyncTriggers,
} from "@/lib/planning/calendar";

/**
 * Keeps calendars current while the app is open (`startAutoSync`): reads the
 * sync's saved state, then starts the triggers, which ask the store for the
 * switch each time they fire. Mounted once, in `AppLayout`. Off macOS the
 * change notice never comes, and the rest still runs.
 */
export function useCalendarAutoSync() {
  useEffect(() => {
    const state = useCalendarSyncStore.getState;
    let active = true;
    let triggers: AutoSyncTriggers | null = null;
    state()
      .load()
      .then(() => {
        if (!active) return;
        triggers = startAutoSync({
          now: () => Date.now(),
          setTimeout: (run, ms) => window.setTimeout(run, ms),
          clearTimeout: (timer) => window.clearTimeout(timer as number),
          setInterval: (run, ms) => window.setInterval(run, ms),
          clearInterval: (timer) => window.clearInterval(timer as number),
          afterPaint: (start) => requestAnimationFrame(() => window.setTimeout(start, 0)),
          enabled: () => state().autoSync,
          linksSyncedAt: () => state().linksSyncedAt,
          sync: (scope) => autoSyncCalendars(scope)?.catch((e) => console.error("calendar sync failed", e)),
          exportActivity: macExportActivity,
        });
      })
      .catch((e) => console.error("reading the calendar sync settings failed", e));
    const unlisten = listen(MAC_CALENDAR_CHANGED_EVENT, () => triggers?.notice()).catch(() => null);
    const onFocus = () => triggers?.focus();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      triggers?.stop();
      window.removeEventListener("focus", onFocus);
      void unlisten.then((off) => off?.());
    };
  }, []);
}
