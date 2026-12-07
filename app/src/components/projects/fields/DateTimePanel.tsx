import { lazy, Suspense, useState } from "react";
import { X } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { sqliteUtcToMs } from "@/lib/format/format";
import { Checkbox } from "@/components/ui/checkbox";
import { DEFAULT_TIME } from "@/components/ui/picker/datePicks";
import { WEEK_START } from "@/lib/planning/calendar/dates";

const Calendar = lazy(() =>
  import("@/components/ui/calendar").then((module) => ({ default: module.Calendar })),
);

/** `HH:mm`: the time input's value is 24-hour whatever it displays. */
function clockValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const dayIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** A stored date as the `Date` it means: a date-only day is local midnight. */
export function storedDate(value: string | null): { current: Date | null; dateOnly: boolean } {
  const parts = value ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(value) : null;
  if (parts) return { current: new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])), dateOnly: true };
  const ms = sqliteUtcToMs(value);
  return { current: ms == null ? null : new Date(ms), dateOnly: false };
}

/**
 * The month calendar and the time under it, writing on every pick: a day
 * keeps the set time, else takes `defaultTime`. `DateTimeField`'s popover and
 * the date picker's "Pick a date…" view. Weeks start on the app's
 * `WEEK_START` (Monday). `check` refuses a date with a reason.
 */
export function DateTimePanel({
  value,
  onCommit,
  defaultTime = "end",
  dateOnly: dateOnlyOverride,
  allowAllDay = false,
  onClear,
  check,
}: {
  /** As stored: a date-only day, SQLite's naive UTC, or an ISO instant. */
  value: string | null;
  /** An ISO date or instant (`check_iso8601`'s contract), null when cleared. */
  onCommit: (iso: string | null) => void;
  defaultTime?: "start" | "end";
  /** Preserve a date-only ISO value and omit the time control. */
  dateOnly?: boolean;
  /** Offer date-only values alongside explicit times, as proposal cards do. */
  allowAllDay?: boolean;
  /** Called after Clear; Clear shows only while there is a value. */
  onClear?: () => void;
  check?: (d: Date) => string | undefined;
}) {
  const stored = storedDate(value);
  const current = stored.current;
  const dateOnly = dateOnlyOverride ?? stored.dateOnly;
  const [error, setError] = useState<string | null>(null);

  // A `Date` built from local parts is the instant meant; `toISOString` is the
  // only place a zone is applied. Never round-trip via `toISOString().slice()`.
  const commit = (d: Date) => {
    const why = check?.(d);
    setError(why ?? null);
    if (!why) onCommit(dateOnly ? dayIso(d) : d.toISOString());
  };

  const pickDay = (day: Date | undefined) => {
    if (!day) return;
    const { h, m } = DEFAULT_TIME[defaultTime];
    const next = new Date(day);
    next.setHours(current ? current.getHours() : h, current ? current.getMinutes() : m, 0, 0);
    commit(next);
  };

  // An emptied time input keeps the date; Clear is what means "no date".
  const pickTime = (raw: string) => {
    const [h, m] = raw.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return;
    const next = new Date(current ?? new Date());
    next.setHours(h, m, 0, 0);
    commit(next);
  };

  return (
    <>
      {/* The calendar's size from its `--cell-size` (24px): seven columns
          plus `p-2` wide, and caption, weekdays and five weeks tall. */}
      <Suspense fallback={<div className="h-[193px] w-[184px]" />}>
        <Calendar
          mode="single"
          selected={current ?? undefined}
          defaultMonth={current ?? undefined}
          onSelect={pickDay}
          weekStartsOn={WEEK_START}
          autoFocus
        />
      </Suspense>
      {error && <p className="px-2 pb-1.5 text-[11.5px] text-destructive">{error}</p>}
      <div className="flex items-center gap-2 border-t border-border-subtle px-2 py-1.5">
        {allowAllDay && (
          <label className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground">
            <Checkbox
              aria-label="All day"
              checked={dateOnly}
              onCheckedChange={(checked) => {
                const next = new Date(current ?? new Date());
                if (checked) onCommit(dayIso(next));
                else {
                  const { h, m } = DEFAULT_TIME[defaultTime];
                  next.setHours(h, m, 0, 0);
                  onCommit(next.toISOString());
                }
              }}
            />
            All day
          </label>
        )}
        {!dateOnly && (
          <>
            <span className="text-[11px] text-muted-foreground">Time</span>
            <input
              type="time"
              value={current ? clockValue(current) : ""}
              onChange={(e) => pickTime(e.target.value)}
              className={cn(
                "rounded-md border border-border-subtle bg-transparent px-1.5 py-0.5 text-[11px] text-foreground outline-none",
                "transition-colors focus:border-brand/40 focus:bg-card",
              )}
            />
          </>
        )}
        <span className="flex-1" />
        {current && (
          <button
            type="button"
            onClick={() => {
              onCommit(null);
              onClear?.();
            }}
            className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X size={11} /> Clear
          </button>
        )}
      </div>
    </>
  );
}
