import type { SubjectProgress, SyncProgress, SyncState } from "./syncStore";

/** What the run's events say, queued in arrival order. */
export type SyncEvent =
  | { kind: "progress"; progress: SyncProgress }
  | { kind: "subjects"; done: number; total: number }
  /** An `error` log naming a subject: it failed, whatever it does next. */
  | { kind: "failed"; course: string };

type Rows = Pick<SyncState, "scraping" | "ended" | "count" | "order" | "rows" | "lead" | "seq">;

export function waiting(code: string): SubjectProgress {
  return { code, phase: null, done: 0, total: 0, label: "", state: "waiting", started: null };
}

const settled = (row: SubjectProgress) => row.state === "done" || row.state === "failed";

/**
 * The rows after `events`. A row changes object only when its event changes
 * it, so a subscriber to one subject ignores the others. `done` and `failed`
 * are final. Events with no run under way (the window reloaded mid-sync) start
 * one, with rows in arrival order.
 */
export function applySyncEvents(s: Rows, events: SyncEvent[]): Partial<SyncState> {
  let { count, order, rows, seq } = s;
  let scraping = s.scraping;
  const touch = (code: string): SubjectProgress => {
    if (!rows[code]) {
      order = [...order, code];
      rows = { ...rows, [code]: waiting(code) };
    }
    return rows[code];
  };
  const put = (row: SubjectProgress) => {
    rows = { ...rows, [row.code]: row };
  };

  for (const event of events) {
    if (!scraping && s.ended === null) scraping = true;
    if (!scraping) continue;
    if (event.kind === "subjects") {
      count = { done: Math.max(count?.done ?? 0, event.done), total: event.total };
      continue;
    }
    if (event.kind === "failed") {
      const row = touch(event.course);
      if (row.state !== "failed") put({ ...row, state: "failed" });
      continue;
    }
    const p = event.progress;
    if (!p.course) continue;
    const row = touch(p.course);
    if (settled(row)) continue;
    if (p.phase === "complete") {
      put({ ...row, state: "done" });
      continue;
    }
    const counted = p.total > 0;
    put({
      ...row,
      state: "running",
      phase: p.phase ?? row.phase,
      done: counted ? p.done : 0,
      total: counted ? p.total : 0,
      label: p.label ?? "",
      started: row.started ?? seq++,
    });
  }

  return { scraping, count, order, rows, seq, lead: leadOf(rows, s.lead) };
}

/** The current lead while it runs; else the running row that started first. */
export function leadOf(rows: Record<string, SubjectProgress>, lead: string | null): string | null {
  if (lead && rows[lead]?.state === "running") return lead;
  let best: SubjectProgress | null = null;
  for (const row of Object.values(rows)) {
    if (row.state !== "running" || row.started == null) continue;
    if (!best || row.started < (best.started ?? Infinity)) best = row;
  }
  return best?.code ?? null;
}
