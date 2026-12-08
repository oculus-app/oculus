import { ArrowsClockwise } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useNow } from "@/hooks/ui/useNow";
import { fmtRecent } from "@/lib/format/format";
import {
  raiseFirstFailure,
  setCalendarAutoSync,
  syncCalendars,
  useCalendarSyncStore,
} from "@/lib/planning/calendar";
import { cn } from "@/lib/utils";

/**
 * "Sync automatically" under the page's title: when calendars last synced
 * (or that a sync runs, from any caller), Sync now and the switch the
 * automatic triggers read (docs/calendar.md, "When calendars sync").
 */
export function SyncRow({ onError }: { onError: (message: string | null) => void }) {
  const syncing = useCalendarSyncStore((s) => s.syncing);
  const lastSyncedAt = useCalendarSyncStore((s) => s.lastSyncedAt);
  const autoSync = useCalendarSyncStore((s) => s.autoSync);
  const now = useNow();
  const status = syncing
    ? "Syncing…"
    : lastSyncedAt != null
      ? `Synced ${fmtRecent(lastSyncedAt, now)}`
      : null;

  const syncNow = () => {
    onError(null);
    syncCalendars("all")
      .then(raiseFirstFailure)
      .catch((e) => onError(String(e)));
  };

  return (
    <div data-calendar-sync-row className="mt-4 flex items-center gap-3 border-y border-border-subtle py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] text-foreground">Sync automatically</div>
        {status && (
          <div
            className={cn(
              "mt-0.5 truncate text-[11.5px] text-muted-foreground tabular-nums",
              syncing && "text-shimmer",
            )}
          >
            {status}
          </div>
        )}
      </div>
      <Button variant="outline" size="xs" disabled={syncing} onClick={syncNow} className="shrink-0 font-normal">
        <ArrowsClockwise size={13} className={cn(syncing && "animate-spin")} />
        {/* A narrow section keeps the icon; the name stays for assistive tech. */}
        <span className="@max-[26rem]:sr-only">Sync now</span>
      </Button>
      <Switch
        aria-label="Sync automatically"
        checked={autoSync}
        onCheckedChange={(on) => {
          setCalendarAutoSync(on).catch((e) => onError(String(e)));
        }}
      />
    </div>
  );
}
