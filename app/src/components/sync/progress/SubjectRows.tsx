import { CheckCircle, XCircle } from "@phosphor-icons/react";
import { Progress } from "@/components/ui/progress";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { COLS } from "@/components/sync/history/constants";
import { displayCode } from "@/lib/format/format";
import { cn } from "@/lib/utils";
import { useSubjectProgress, useSyncStore } from "@/stores/sync/syncStore";
import { rowCount, rowStatus, statusWord, type RowStatus } from "./status";

/**
 * The run's subjects under its history row, one 32px line each on the table's
 * columns: state mark, subject, phase or state, the phase's count and its bar.
 * Every line keeps its height and every column its width whatever the state.
 */
export function SubjectRows() {
  const order = useSyncStore((s) => s.order);
  const live = useSyncStore((s) => s.scraping);
  if (order.length === 0) return null;
  return (
    <div role="list" className="pb-1.5">
      {order.map((code) => <SubjectRow key={code} code={code} live={live} />)}
    </div>
  );
}

function SubjectRow({ code, live }: { code: string; live: boolean }) {
  const row = useSubjectProgress(code);
  if (!row) return null;
  const status = rowStatus(row, live);
  const quiet = status === "waiting" || status === "unstarted";
  const count = rowCount(row, status);
  return (
    <div role="listitem" data-subject-row={code} data-status={status} className={cn(COLS, "h-8")}>
      <Mark status={status} />
      <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs", quiet ? "text-muted-foreground" : "text-foreground")}>
        <SubjectIcon code={code} size={12} className="shrink-0" />
        <span className="truncate">{displayCode(code)}</span>
      </span>
      <span
        className={cn(
          "truncate text-[11px]",
          status === "failed" ? "text-destructive" : status === "running" ? "text-foreground/80" : "text-muted-foreground",
        )}
      >
        {statusWord(row, status)}
      </span>
      <span className="text-[11px] tabular-nums text-muted-foreground">{count}</span>
      <Bar row={row} status={status} />
      <span />
    </div>
  );
}

/** A settled row's mark in the caret column; none while it waits or runs. */
function Mark({ status }: { status: RowStatus }) {
  if (status === "done") return <CheckCircle size={12} weight="fill" className="text-success" aria-hidden />;
  if (status === "failed") return <XCircle size={12} weight="fill" className="text-destructive" aria-hidden />;
  return <span />;
}

/** Filled to the phase's count while it has one, a sweep while it doesn't,
 *  full once done; a stopped row keeps where it got to, muted. */
function Bar({ row, status }: { row: { done: number; total: number }; status: RowStatus }) {
  const track = "h-1 w-full max-w-56";
  if (status === "running" && row.total === 0) {
    return (
      <div className={cn(track, "overflow-hidden rounded-full bg-secondary")}>
        <div className="progress-sweep h-full w-full" />
      </div>
    );
  }
  const counted = (status === "running" || status === "stopped") && row.total > 0;
  const value = status === "done" ? 100 : counted ? (row.done / row.total) * 100 : 0;
  return (
    <Progress
      value={value}
      aria-label="Progress"
      className={track}
      indicatorClassName={status === "running" ? "bg-brand" : "bg-muted-foreground/40"}
    />
  );
}
