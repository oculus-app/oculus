// Lecture lists and Canvas calendars sync per subject beside the scrape,
// started with it (`startAlongside`); `scrape-complete` waits for them, then
// syncs the other calendars and the export, which read every subject's rows
// (`afterScrape`). See docs/sync.md.
import { invoke } from "@tauri-apps/api/core";
import { addLog, getSyncOptions, type SyncOptions } from "@/lib/db";
import { LECTURES_CHANGED_EVENT } from "@/lib/lectures/download";
import { CALENDAR_UPDATED_EVENT, syncCalendar } from "@/lib/planning/calendar/model";
import { syncCalendars } from "@/lib/planning/calendar/sync";
import { useSyncStore } from "@/stores/sync/syncStore";

/** Subjects whose lecture lists sync at once. Rust caps their Echo360
 *  requests across the app (`sources/echo360/slots.rs`). */
export const LECTURE_LANES = 2;
/** Subjects whose Canvas calendars sync at once; the governor paces Canvas. */
export const CALENDAR_LANES = 2;

type Subject = { id: number; code: string };
type Options = Pick<SyncOptions, "lectures" | "calendar">;

/** What the side work calls; tests pass their own. */
export interface SideWork {
  options(): Promise<Options>;
  lectures(subjectId: number): Promise<unknown>;
  calendar(subjectId: number): Promise<void>;
  /** The calendars that aren't Canvas's, then the export; their failures. */
  others(): Promise<string[]>;
  warn(message: string): void;
  dispatch(event: string): void;
}

const live: SideWork = {
  options: getSyncOptions,
  lectures: (canvasCourseId) => invoke<number>("echo360_sync_lectures", { canvasCourseId }),
  calendar: syncCalendar,
  others: () => syncCalendars("all"),
  warn: (message) => void addLog(message, "warning").catch(() => {}),
  dispatch: (event) => window.dispatchEvent(new CustomEvent(event)),
};

interface Run {
  options: Options;
  /** Set when the run is cancelled: no subject starts after it. */
  stopped: boolean;
  done: Promise<void>;
}

/** Runs started beside a scrape, by `sync_runs` id, until `afterScrape`. */
const runs = new Map<number, Run>();

/** `work` for each subject, `width` at a time, until the run stops. */
async function inLanes(run: Run, subjects: Subject[], width: number, work: (s: Subject) => Promise<void>) {
  let next = 0;
  const lane = async () => {
    while (!run.stopped && next < subjects.length) await work(subjects[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(width, subjects.length) }, lane));
}

function begin(subjects: Subject[], options: Options, side: SideWork): Run {
  const run: Run = { options, stopped: false, done: Promise.resolve() };
  const lectures = options.lectures
    ? inLanes(run, subjects, LECTURE_LANES, async (s) => {
        try {
          await side.lectures(s.id);
          side.dispatch(LECTURES_CHANGED_EVENT);
        } catch (err) {
          side.warn(`lectures ${s.code}: ${err}`);
        }
      })
    : null;
  const calendars = options.calendar
    ? inLanes(run, subjects, CALENDAR_LANES, async (s) => {
        try {
          await side.calendar(s.id);
          side.dispatch(CALENDAR_UPDATED_EVENT);
        } catch (err) {
          side.warn(`calendar ${s.code}: ${err}`);
        }
      })
    : null;
  run.done = Promise.all([lectures, calendars]).then(() => {});
  return run;
}

/** Start a run's per-subject lecture lists and calendars, as its scrape
 *  starts. A run already started is left alone. */
export function startAlongside(runId: number, subjects: Subject[], options: Options, side = live): void {
  // A run whose scrape already completed has its subjects started by `afterScrape`.
  if (runs.has(runId) || useSyncStore.getState().runId !== runId) return;
  runs.set(runId, begin(subjects, options, side));
}

/** No further subject starts for this run; those under way finish. */
export function stopAlongside(runId: number | null): void {
  const run = runId == null ? undefined : runs.get(runId);
  if (run) run.stopped = true;
}

/**
 * A run's end, from `scrape-complete`: wait for its subjects (started now for
 * a run that began without them, such as a confirmed job's), then sync the
 * other calendars and the export. A cancelled run starts nothing more.
 */
export async function afterScrape(
  runId: number | null,
  subjects: Subject[],
  cancelled: boolean,
  side = live,
): Promise<void> {
  const early = runId == null ? undefined : runs.get(runId);
  if (runId != null) runs.delete(runId);
  if (cancelled) {
    if (early) early.stopped = true;
    return;
  }
  if (!early && subjects.length === 0) return;
  const run = early ?? begin(subjects, await side.options(), side);
  await run.done;
  if (!run.options.calendar) return;
  for (const failure of await side.others()) side.warn(`calendar ${failure}`);
  side.dispatch(CALENDAR_UPDATED_EVENT);
}
