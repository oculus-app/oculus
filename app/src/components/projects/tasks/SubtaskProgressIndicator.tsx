import { cn } from "@/lib/utils";
import type { SubtaskProgress } from "./taskTree";

/** A parent's full checklist progress, including children hidden by filters:
 *  a brand ring (green when complete) and `done/total`. */
export function SubtaskProgressIndicator({ progress }: { progress: SubtaskProgress }) {
  const { done, total, pct } = progress;
  return (
    <span className="inline-flex h-5 items-center gap-1 rounded-full border border-border pr-[7px] pl-[5px] text-[11.5px] tabular-nums text-muted-foreground">
      <svg aria-hidden="true" width="13" height="13" viewBox="0 0 20 20" className={cn("shrink-0", done === total ? "text-success" : "text-brand")}>
        <circle cx="10" cy="10" r="7.5" fill="none" strokeWidth="2.4" className="stroke-border" />
        {pct > 0 && <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="2.4" pathLength="100" strokeDasharray={`${pct} 100`} strokeLinecap="round" transform="rotate(-90 10 10)" />}
      </svg>
      <span>{done}/{total}</span>
    </span>
  );
}
