import type { CalendarSyncScope } from "./queue";

/** Emitted by `sources/mac_calendar/notice.rs` on Calendar's change notice. */
export const MAC_CALENDAR_CHANGED_EVENT = "mac-calendar-changed";
/** A notice waits this long for the next before a run, since iCloud sends bursts. */
export const NOTICE_DEBOUNCE_MS = 3_000;
/** Runs started by notices begin at least this far apart. */
export const NOTICE_GAP_MS = 30_000;
/** The longest the gap grows while notice-driven runs keep writing. */
export const NOTICE_GAP_MAX_MS = 60 * 60_000;
/** How often calendar links refresh, and how old a refresh focus finds stale. */
export const LINKS_EVERY_MS = 60 * 60_000;

type Timer = unknown;

/** What the triggers need from the app, so tests can run them on a fake clock. */
export interface AutoSyncEnv {
  now(): number;
  setTimeout(run: () => void, ms: number): Timer;
  clearTimeout(timer: Timer): void;
  setInterval(run: () => void, ms: number): Timer;
  clearInterval(timer: Timer): void;
  /** Runs `start` once the first page has painted. */
  afterPaint(start: () => void): void;
  /** "Sync automatically", read each time a trigger fires. */
  enabled(): boolean;
  /** When calendar links last finished refreshing, or null. */
  linksSyncedAt(): number | null;
  /** Starts a sync; settles when the run covering it has finished. */
  sync(scope: CalendarSyncScope): Promise<unknown> | void;
  /** `macExportActivity`: Calendar writes and failed export runs so far. */
  exportActivity(): number;
}

export interface AutoSyncTriggers {
  /** Calendar reported a change (`MAC_CALENDAR_CHANGED_EVENT`). */
  notice(): void;
  /** The window came back. */
  focus(): void;
  stop(): void;
}

/**
 * The automatic syncs while the app is open: everything once after the first
 * paint, the Mac's calendars 3 s after Calendar's last change notice (runs at
 * least 30 s apart; a notice inside the gap runs when it ends), calendar links
 * every hour, and on focus when their last refresh is over an hour old (a
 * sleeping Mac skips timers). Each checks the switch when it fires. A
 * notice-driven run that wrote to Calendar or whose export failed may have set
 * off the next notice itself, so the gap doubles, up to an hour; one that did
 * neither puts it back to 30 s.
 */
export function startAutoSync(env: AutoSyncEnv): AutoSyncTriggers {
  let stopped = false;
  // The launch run refreshes links, so the hour counts from now.
  let linksAskedAt = env.now();
  let debounce: Timer | null = null;
  let gap: Timer | null = null;
  let noticeRanAt: number | null = null;
  let noticeGap = NOTICE_GAP_MS;

  const fire = (scope: CalendarSyncScope): Promise<unknown> | null => {
    if (stopped || !env.enabled()) return null;
    return Promise.resolve(env.sync(scope));
  };
  const links = () => {
    if (fire("links")) linksAskedAt = env.now();
  };
  const noticeRun = () => {
    gap = null;
    const before = env.exportActivity();
    const run = fire("mac");
    if (!run) return;
    noticeRanAt = env.now();
    const settle = () => {
      noticeGap = env.exportActivity() > before ? Math.min(noticeGap * 2, NOTICE_GAP_MAX_MS) : NOTICE_GAP_MS;
    };
    run.then(settle, settle);
  };
  const settled = () => {
    debounce = null;
    if (gap) return;
    const wait = noticeRanAt == null ? 0 : noticeRanAt + noticeGap - env.now();
    if (wait > 0) gap = env.setTimeout(noticeRun, wait);
    else noticeRun();
  };

  env.afterPaint(() => fire("all"));
  const hourly = env.setInterval(links, LINKS_EVERY_MS);

  return {
    notice() {
      if (stopped) return;
      if (debounce) env.clearTimeout(debounce);
      debounce = env.setTimeout(settled, NOTICE_DEBOUNCE_MS);
    },
    focus() {
      const last = Math.max(env.linksSyncedAt() ?? 0, linksAskedAt);
      if (env.now() - last > LINKS_EVERY_MS) links();
    },
    stop() {
      stopped = true;
      env.clearInterval(hourly);
      if (debounce) env.clearTimeout(debounce);
      if (gap) env.clearTimeout(gap);
    },
  };
}
