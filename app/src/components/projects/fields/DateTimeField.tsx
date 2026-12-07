import { useState } from "react";
import { CalendarBlank, type Icon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { dateTimeLabel } from "@/components/ui/picker/datePicks";
import { isEndOfDay } from "@/lib/format/dueLabel";
import { DateTimePanel, storedDate } from "./DateTimePanel";
import { PILL } from "./pill";

/** Picked in a popover — see docs/ui.md (no native date inputs). */
export function DateTimeField({
  value,
  onCommit,
  defaultTime = "end",
  placeholder = "Empty",
  variant = "field",
  icon: Glyph = CalendarBlank,
  label: fieldLabel,
  className,
  dateOnly: dateOnlyOverride,
  allowAllDay = false,
  quietEndOfDay = false,
}: {
  /** As stored: a date-only day, SQLite's naive UTC, or an ISO instant. */
  value: string | null;
  /** An ISO date or instant (`check_iso8601`'s contract), null when cleared. */
  onCommit: (iso: string | null) => void;
  defaultTime?: "start" | "end";
  placeholder?: string;
  /** `pill` is the rounded property pill a project proposal card uses;
   *  `field` the quiet inline field the dialogs and proposals use. */
  variant?: "field" | "pill";
  /** The trigger's glyph. */
  icon?: Icon;
  /** What the date is ("Due date"), for the trigger's tooltip and name. */
  label?: string;
  className?: string;
  /** Preserve a date-only ISO value and omit the time control. */
  dateOnly?: boolean;
  /** Offer date-only values alongside explicit times, as proposal cards do. */
  allowAllDay?: boolean;
  /** Leave the pickers' default 23:59 out of the label, as the Tasks list
   *  (`dueLabel`) and proposal cards do. */
  quietEndOfDay?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const stored = storedDate(value);
  const current = stored.current;
  const dateOnly = dateOnlyOverride ?? stored.dateOnly;
  const text = current ? dateTimeLabel(current, new Date(), dateOnly || (quietEndOfDay && isEndOfDay(current))) : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={fieldLabel}
          aria-label={fieldLabel ? `${fieldLabel}: ${text ?? "not set"}` : undefined}
          className={cn(
            variant === "pill"
              ? PILL
              : [
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-1.5 py-1 text-xs transition-colors",
                  "hover:border-border-subtle hover:bg-surface",
                  open && "border-border-subtle bg-surface",
                ],
            current
              ? "text-foreground"
              : variant === "pill"
                ? "text-muted-foreground"
                : "text-muted-foreground/60",
            className,
          )}
        >
          <Glyph size={13} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{text ?? placeholder}</span>
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-auto p-0">
        <DateTimePanel
          value={value}
          onCommit={onCommit}
          defaultTime={defaultTime}
          dateOnly={dateOnlyOverride}
          allowAllDay={allowAllDay}
          onClear={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
