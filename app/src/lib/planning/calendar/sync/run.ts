import type { CalendarSyncScope } from "./queue";

/** The steps a sync runs, so tests can stand them in. */
export interface CalendarSyncParts {
  /** Refreshes every imported calendar link; resolves with its failures. */
  links(): Promise<string[]>;
  /** Re-lists the Mac's calendars and re-imports the imported ones. */
  mac(): Promise<void>;
  /** Runs the export into the Mac's Calendar. */
  export(): Promise<void>;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One sync of `scope`: links, then the Mac's imports, then the export. A step
 * that fails is named in the result and the next still runs; each step has
 * already recorded its error on its calendar's row, keeping the old events.
 */
export async function runScope(scope: CalendarSyncScope, parts: CalendarSyncParts): Promise<string[]> {
  const failures: string[] = [];
  if (scope !== "mac") {
    try {
      failures.push(...(await parts.links()));
    } catch (e) {
      failures.push(`Calendar links: ${reason(e)}`);
    }
  }
  if (scope !== "links") {
    try {
      await parts.mac();
    } catch (e) {
      failures.push(`Mac Calendar: ${reason(e)}`);
    }
    try {
      await parts.export();
    } catch (e) {
      failures.push(`Oculus calendar: ${reason(e)}`);
    }
  }
  return failures;
}
