import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { SyncLine } from "@/components/sync/progress/SyncLine";
import { cn } from "@/lib/utils";
import { useSyncStore } from "@/stores/sync/syncStore";
import { useFirstSync } from "./firstSync";

/**
 * The sync's progress as one slim line, for the steps after Library: the
 * subject running longest and the run's subjects done behind a bar, then how
 * the run setup started ended. Renders nothing before setup asks for a sync,
 * unless one is already running.
 */
export function SyncProgressLine({ className }: { className?: string }) {
  const scraping = useSyncStore((s) => s.scraping);
  const completedAt = useSyncStore((s) => s.completedAt);
  const syncError = useSyncStore((s) => s.error);
  const { started, baseline, error: startError } = useFirstSync();

  const row = cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", className);

  if (scraping) {
    return <SyncLine bar className={className} />;
  }

  if (!started) return null;

  if (startError) {
    return (
      <p data-selectable className={cn(row, "text-warning")}>
        <WarningCircle size={13} className="shrink-0" />
        <span className="min-w-0">The first sync didn't start: {startError}</span>
      </p>
    );
  }

  if (completedAt > baseline) {
    return syncError ? (
      <p data-selectable className={cn(row, "text-warning")}>
        <WarningCircle size={13} className="shrink-0" />
        <span className="min-w-0">The sync stopped: {syncError}</span>
      </p>
    ) : (
      <p className={row}>
        <CheckCircle size={13} weight="fill" className="shrink-0 text-success" />
        Sync finished.
      </p>
    );
  }

  return null;
}
