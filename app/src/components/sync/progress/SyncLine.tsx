import { ArrowsClockwise } from "@phosphor-icons/react";
import { Progress } from "@/components/ui/progress";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { displayCode } from "@/lib/format/format";
import { syncPhaseWord } from "@/lib/pipeline/syncPhase";
import { cn } from "@/lib/utils";
import { useSyncCount, useSyncLead } from "@/stores/sync/syncStore";

export interface LeadSubject {
  code: string;
  phase: string | null;
  done: number;
  total: number;
}

/** One subject at work: its icon and short code, the phase's word and, when
 *  the phase counts, its count. */
export function SyncLead({ lead, className }: { lead: LeadSubject; className?: string }) {
  const word = syncPhaseWord(lead.phase);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <SubjectIcon code={lead.code} size={12} className="shrink-0" />
      <span className="shrink-0 text-foreground/80">{displayCode(lead.code)}</span>
      {word && <span className="min-w-0 truncate">{word}</span>}
      {lead.total > 0 && <span className="shrink-0 tabular-nums">{lead.done}/{lead.total}</span>}
    </span>
  );
}

/**
 * A running sync on one line: subjects done of the run's, then the subject
 * that has run longest, which changes only when it finishes. `bar` puts the
 * count at the end behind a bar, for a line that spans its column.
 */
export function SyncLine({ bar = false, className }: { bar?: boolean; className?: string }) {
  const count = useSyncCount();
  const lead = useSyncLead();
  const figures = count && count.total > 0 ? `${count.done}/${count.total}` : null;
  return (
    <div role="status" className={cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", className)}>
      <ArrowsClockwise size={13} className="shrink-0 animate-spin will-change-transform" aria-hidden />
      {!bar && figures && <span className="shrink-0 tabular-nums">{figures}</span>}
      {lead && <SyncLead lead={lead} />}
      {bar && figures && count && (
        <>
          <Progress value={(count.done / count.total) * 100} aria-label="Subjects synced" className="ml-auto h-1 w-20 shrink-0" />
          <span className="shrink-0 tabular-nums">{figures}</span>
        </>
      )}
    </div>
  );
}
