import { Warning } from "@phosphor-icons/react";
import { TagDot } from "@/components/projects/tags/TagDot";
import { calendarTagColor } from "@/lib/planning/calendar";
import { cn } from "@/lib/utils";

/**
 * A calendar's colour and name, muted while it is off, over its account or
 * event count. An error takes that line's place, in full since it says what
 * to do; a `warning` (Oculus's paused notes) is amber with a sign.
 */
export function RowLabel({ color, name, off, detail, error, warning }: {
  color: string;
  name: string;
  off?: boolean;
  detail?: string | null;
  error?: string | null;
  warning?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-start gap-2.5">
      <TagDot color={calendarTagColor(color)} className="mt-[5px] size-2.5" />
      <span className="min-w-0">
        <span className={cn("block truncate text-[12.5px]", off ? "text-muted-foreground" : "text-foreground")}>
          {name}
        </span>
        {error ? (
          warning ? (
            <span className="flex items-start gap-1 text-[11px] leading-snug text-warning">
              <Warning size={11} weight="fill" className="mt-[2px] shrink-0" />
              <span>{error}</span>
            </span>
          ) : (
            <span className="block text-[11px] leading-snug text-destructive">{error}</span>
          )
        ) : detail ? (
          <span className="block truncate text-[11px] text-muted-foreground tabular-nums">{detail}</span>
        ) : null}
      </span>
    </span>
  );
}
