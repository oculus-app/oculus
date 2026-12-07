import { useCallback, useMemo, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { CalendarBlank, CalendarCheck, CalendarDots, CaretLeft, XCircle } from "@phosphor-icons/react";
import { PropertyMenu } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import {
  PICK_DATE,
  REMOVE_DATE,
  dateConflict,
  dateId,
  dateOfId,
  parsedPick,
  quickPicks,
  type DateKind,
} from "@/components/ui/picker/datePicks";
import { DateTimePanel, storedDate } from "./DateTimePanel";

const ICONS: Record<string, ReactElement> = {
  [PICK_DATE]: <CalendarDots size={14} />,
  [REMOVE_DATE]: <XCircle size={14} />,
};
const withIcon = (icon: ReactElement) => (item: PickerItem): PickerItem => ({ ...item, icon: ICONS[item.id] ?? icon });

/**
 * A due or start date picked from a {@link PropertyMenu}: a typed date
 * ("fri 5pm", parsed by `datePicks.ts`) leads, then the quick picks, Pick a
 * date… (the calendar and time of {@link DateTimePanel} in the same popover)
 * and Remove. A due date must come after `other` (the start) and a start
 * before it; a pick that breaks that is disabled with its reason. `footer`
 * replaces the typing hint under the list.
 */
export function DatePicker({
  kind,
  value,
  other,
  onCommit,
  trigger,
  open: openProp,
  onOpenChange,
  anchor,
  side,
  align,
  footer,
}: {
  kind: DateKind;
  /** As stored: a date-only day, SQLite's naive UTC, or an ISO instant. */
  value: string | null;
  /** The other date of the pair (the start for a due date), as stored. */
  other?: string | null;
  /** An ISO instant, or the stored day kept date-only; null when removed. */
  onCommit: (iso: string | null) => void;
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchor?: RefObject<HTMLElement | null>;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  footer?: ReactNode;
}) {
  const [own, setOwn] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const open = openProp ?? own;
  const setOpen = (next: boolean) => {
    if (!next) setCalendar(false);
    if (openProp === undefined) setOwn(next);
    onOpenChange?.(next);
  };

  const current = storedDate(value).current;
  const otherMs = storedDate(other ?? null).current?.getTime() ?? null;
  // Read when the menu opens, so Today is today's even after midnight.
  const items = useMemo(
    () => (open ? quickPicks(kind, new Date(), { hasValue: value != null, other: otherMs }).map(withIcon(<CalendarBlank size={14} />)) : []),
    [open, kind, value, otherMs],
  );
  const parse = useCallback(
    (query: string) => parsedPick(query, kind, new Date(), otherMs).map(withIcon(<CalendarCheck size={14} />)),
    [kind, otherMs],
  );

  const pick = (id: string) => {
    if (id === PICK_DATE) {
      setCalendar(true);
      return false;
    }
    if (id === REMOVE_DATE) return onCommit(null);
    const d = dateOfId(id);
    if (d) onCommit(d.toISOString());
  };

  const name = kind === "due" ? "Due date" : "Start date";
  return (
    <PropertyMenu
      trigger={trigger}
      anchor={anchor}
      open={open}
      onOpenChange={setOpen}
      side={side}
      align={align}
      items={items}
      value={current ? dateId(current) : null}
      onPick={pick}
      parse={parse}
      filter={false}
      placeholder={kind === "due" ? "Set due date…" : "Set start date…"}
      label={name}
      shortcut={kind === "due" ? "⇧D" : undefined}
      fieldIcon={<CalendarBlank size={14} />}
      footer={footer ?? <span className="truncate">Try “fri 5pm”, “12 dec”, “in 3 days”</span>}
      onBack={() => setCalendar(false)}
      view={
        calendar ? (
          <div className="[&_[data-slot=calendar]]:mx-auto">
            <button
              type="button"
              onClick={() => setCalendar(false)}
              className="flex h-[34px] w-full cursor-pointer items-center gap-1.5 border-b border-border-subtle px-3 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <CaretLeft size={12} />
              {name}
            </button>
            <DateTimePanel
              value={value}
              onCommit={onCommit}
              defaultTime={kind === "due" ? "end" : "start"}
              onClear={() => setOpen(false)}
              check={(d) => {
                const why = dateConflict(kind, d, otherMs);
                return why && `${name} can't be ${why.toLowerCase()}`;
              }}
            />
          </div>
        ) : undefined
      }
    />
  );
}
