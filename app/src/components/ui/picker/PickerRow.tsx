import type { MouseEvent, ReactNode } from "react";
import { CaretRight, Check, Minus, Plus } from "@phosphor-icons/react";

import { cn } from "@/lib/utils";
import type { Match, PickerRow as Row } from "./usePickerList";

/** Whether a row's value is held: by all (`true`), by some of a mixed selection, or not. */
export type RowCheck = boolean | "mixed";

type Handlers = {
  id: string;
  index: number;
  active: boolean;
  onHover: (e: MouseEvent, index: number) => void;
  onPick: (index: number) => void;
};

const ROW =
  "flex w-full min-h-[30px] items-center gap-[9px] rounded-lg px-2 text-left text-[13px] text-popover-foreground outline-none";

/**
 * One line of a {@link PropertyMenu} list: a 30px option (checkbox in a multi
 * picker, glyph, label with the match bolded, hint, check, number key), a
 * section heading, a fold, or the create row.
 */
export function PickerRow({
  row,
  multi,
  check,
  pending,
  ...h
}: Handlers & { row: Row; multi: boolean; check: RowCheck; pending?: boolean }) {
  if (row.kind === "heading") {
    return (
      <div role="presentation" className={cn("px-2 pt-2 pb-1 text-[11px] text-muted-foreground", !row.first && "mt-1 border-t border-border-subtle")}>
        {row.section}
      </div>
    );
  }

  // A press keeps focus in the search field.
  const common = {
    id: h.id,
    type: "button" as const,
    tabIndex: -1,
    "data-index": h.index,
    "data-active": h.active || undefined,
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onMouseMove: (e: MouseEvent) => h.onHover(e, h.index),
    onClick: () => h.onPick(h.index),
  };

  if (row.kind === "fold") {
    return (
      <button
        {...common}
        aria-expanded={row.open}
        className={cn(ROW, "min-h-7 gap-1.5 text-[11px] text-muted-foreground", h.active && "bg-accent text-foreground", !row.first && "mt-1")}
      >
        <CaretRight size={9} weight="bold" className={cn("shrink-0", row.open && "rotate-90")} />
        <span className="truncate">{row.section}</span>
        <span className="tabular-nums">({row.count})</span>
      </button>
    );
  }

  if (row.kind === "create") {
    return (
      <button
        {...common}
        role="option"
        aria-selected={false}
        disabled={pending}
        className={cn(ROW, "text-muted-foreground disabled:opacity-60", h.active && "bg-accent text-foreground")}
      >
        <Plus size={13} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">Create &ldquo;{row.name}&rdquo;</span>
      </button>
    );
  }

  const { item } = row;
  const danger = item.tone === "danger";
  return (
    <button
      {...common}
      role="option"
      aria-selected={check === true}
      aria-checked={multi ? (check === "mixed" ? "mixed" : check) : undefined}
      aria-disabled={item.disabled ? true : undefined}
      title={item.disabled}
      className={cn(ROW, h.active && "bg-accent", item.disabled && "cursor-default py-1", danger && "text-destructive")}
    >
      {multi && <Box check={check} />}
      {item.icon != null && (
        <span className={cn("flex size-4 shrink-0 items-center justify-center", item.disabled && "opacity-50")}>{item.icon}</span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate", item.disabled && "text-muted-foreground")}>
          <Label text={item.label} match={row.match} />
        </span>
        {/* The reason wraps: cut short, it no longer says why (a long date hint leaves it little room). */}
        {item.disabled && <span className="text-[11px] leading-snug text-muted-foreground">{item.disabled}</span>}
      </span>
      {item.hint && <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{item.hint}</span>}
      {!multi && check === true && <Check size={13} aria-label="Current" className="shrink-0 text-foreground" />}
      {row.number != null && (
        <span className="w-3 shrink-0 text-right text-[11.5px] tabular-nums text-muted-foreground">{row.number}</span>
      )}
    </button>
  );
}

/** A multi row's checkbox, a dash when some of a mixed selection hold it. */
function Box({ check }: { check: RowCheck }) {
  const on = check !== false;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-[15px] shrink-0 items-center justify-center rounded-[4px] border",
        on ? "border-brand bg-brand text-brand-foreground" : "border-border",
      )}
    >
      {check === true && <Check size={10} weight="bold" />}
      {check === "mixed" && <Minus size={10} weight="bold" />}
    </span>
  );
}

function Label({ text, match }: { text: string; match: Match | null }): ReactNode {
  if (!match) return text;
  return (
    <>
      {text.slice(0, match.start)}
      <strong className="font-semibold">{text.slice(match.start, match.end)}</strong>
      {text.slice(match.end)}
    </>
  );
}
