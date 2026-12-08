import type { SubjectProgress } from "@/stores/sync/syncStore";
import { syncPhaseWord } from "@/lib/pipeline/syncPhase";

/** What a subject's row says: its phase while it runs, else its state.
 *  `stopped` and `unstarted` are a running or waiting row once the run has
 *  ended (a cancel or a dead session). */
export type RowStatus = "waiting" | "running" | "done" | "failed" | "stopped" | "unstarted";

export function rowStatus(row: SubjectProgress, live: boolean): RowStatus {
  if (row.state === "done" || row.state === "failed") return row.state;
  if (live) return row.state;
  return row.state === "running" ? "stopped" : "unstarted";
}

const WORD: Record<Exclude<RowStatus, "running">, string> = {
  waiting: "Waiting",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  unstarted: "Not started",
};

/** The row's word: the phase while running (none while it only announces a
 *  phase this app has no word for), else the state. */
export function statusWord(row: SubjectProgress, status: RowStatus): string {
  return status === "running" ? (syncPhaseWord(row.phase) ?? "") : WORD[status];
}

/** `120/403` when the phase counts its items and the row is still at it. */
export function rowCount(row: SubjectProgress, status: RowStatus): string | null {
  return (status === "running" || status === "stopped") && row.total > 0 ? `${row.done}/${row.total}` : null;
}
