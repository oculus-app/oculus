import { useCalendarSyncStore } from "@/stores/planning/calendarSyncStore";
import { syncMacExport } from "../export";
import { refreshLinkCalendars } from "../links";
import { refreshMacCalendars } from "../macCalendar";
import { scopeQueue, type CalendarSyncScope } from "./queue";
import { runScope } from "./run";

export { mergeScopes, type CalendarSyncScope } from "./queue";
export * from "./triggers";
export { useCalendarSyncStore } from "@/stores/planning/calendarSyncStore";

const store = () => useCalendarSyncStore.getState();

const queue = scopeQueue(
  async (scope) => {
    const failures = await runScope(scope, {
      links: () => refreshLinkCalendars(),
      mac: refreshMacCalendars,
      export: syncMacExport,
    });
    await store().finished({ at: Date.now(), links: scope !== "mac", failures });
    return failures;
  },
  { busy: (busy) => store().setSyncing(busy), autoAllowed: () => store().autoSync },
);

/**
 * Syncs the calendars that aren't Canvas's: `links` refreshes calendar links,
 * `mac` the Mac's imported calendars and then the export, `all` both. Runs
 * never overlap (`scopeQueue`); resolves with the failures of the run that
 * covered this call, which `useCalendarSyncStore` also records.
 */
export function syncCalendars(scope: CalendarSyncScope): Promise<string[]> {
  return queue.request(scope);
}

/** What the automatic triggers call: nothing while "Sync automatically" is
 *  off, and a queued run of theirs is dropped if it goes off meanwhile. */
export function autoSyncCalendars(scope: CalendarSyncScope): Promise<string[]> | null {
  return store().autoSync ? queue.request(scope, true) : null;
}

/** "Sync automatically" (`calendar.autoSync`), on when unset. */
export function getCalendarAutoSync(): boolean {
  return store().autoSync;
}

export function setCalendarAutoSync(on: boolean): Promise<void> {
  return store().setAutoSync(on);
}

/** Rejects with the first failure, for callers that show one error. */
export function raiseFirstFailure(failures: readonly string[]): void {
  if (failures.length > 0) throw failures[0];
}
