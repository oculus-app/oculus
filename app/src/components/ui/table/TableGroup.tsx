import { Children, type ReactNode } from "react";
import { CaretDown, Plus } from "@phosphor-icons/react";
import { Fold } from "@/components/ui/Fold";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A foldable group inside a `GridTable` under a 34px band that sticks to the
 * top while its rows scroll (the table passes `stickyGroups`): the fill, the
 * display font, a mark and a count pill set it apart from the rows. `onAdd`
 * puts a `+` at its right end, a sibling of the fold button. A list with
 * keys (`useListKeys`) marks its focused band with `focused`.
 */
export function TableGroup({ label, count, icon, open, onToggle, onAdd, addLabel, listKey, focused = false, children }: {
  label: string;
  count: number;
  icon?: ReactNode;
  open: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  /** The `+`'s name, e.g. "New task in Todo". */
  addLabel?: string;
  /** The band's `data-list-key`, by which its list finds it to scroll to. */
  listKey?: string;
  /** The list's focus is on this band: the inset brand bar rows use too. */
  focused?: boolean;
  children: ReactNode;
}) {
  return (
    <section aria-label={label}>
      <div data-list-key={listKey} className={cn(
        "sticky top-0 z-10 flex h-[34px] items-center border-b border-border bg-surface-raised",
        focused && "shadow-[inset_2px_0_0_var(--color-brand)]",
      )}>
        <button type="button" aria-expanded={open} onClick={onToggle}
          className="relative flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5 pr-2 pl-5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/25">
          <CaretDown size={10} weight="bold" aria-hidden
            className={cn("pointer-events-none absolute left-[5px] shrink-0 text-muted-foreground transition-transform will-change-transform", !open && "-rotate-90")} />
          {icon}
          <span className="min-w-0 truncate font-display text-[13px] font-semibold text-foreground">{label}</span>
          <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-foreground/10 px-1.5 text-[10.5px] font-medium text-foreground/80 tabular-nums">
            {count}
          </span>
        </button>
        {onAdd && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label={addLabel ?? `Add to ${label}`} onClick={onAdd}
                className="mr-3.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <Plus size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{addLabel ?? `Add to ${label}`}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {Children.toArray(children).length > 0 && (
        <Fold open={open}>
          <div className="divide-y divide-border-subtle border-b border-border-subtle">{children}</div>
        </Fold>
      )}
    </section>
  );
}
