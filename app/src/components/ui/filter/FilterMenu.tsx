import type { ComponentProps, ReactNode } from "react";
import { FunnelSimple } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * A toolbar's outline "Filter" pill with its funnel. `count` is how many
 * filters narrow the list: it tints the pill and shows beside the word;
 * `end` (a key cap) follows it. The trigger of a {@link FilterMenu}, or of
 * Tasks' field menu.
 */
export function FilterButton({ count, end, className, ...rest }: ComponentProps<typeof Button> & { count: number; end?: ReactNode }) {
  return (
    <Button
      variant="outline"
      size="sm"
      {...rest}
      className={cn("shrink-0 gap-1.5 font-normal", count > 0 && "border-brand/40 text-brand", className)}
    >
      <FunnelSimple size={13} className={count > 0 ? undefined : "text-muted-foreground"} />
      Filter
      {count > 0 && <span className="tabular-nums">({count})</span>}
      {end}
    </Button>
  );
}

/**
 * A toolbar's Filter button over a popover of sections, at a fixed width so
 * nothing resizes it. `count` is how many sections narrow the list: it tints
 * the button and shows beside the word. Picking never closes the popover, so
 * several can be set at once.
 */
export function FilterMenu({
  count,
  align = "end",
  children,
}: {
  count: number;
  align?: "start" | "end";
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <FilterButton count={count} />
      </PopoverTrigger>
      <PopoverContent align={align} className="w-80 p-0">
        <div className="px-4 py-3">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

/** One titled block of a `FilterMenu`, its `action` at the title's right. */
export function FilterSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="py-2">
      <div className="mb-1.5 flex items-baseline justify-between px-0.5">
        <span className="text-[11px] font-medium text-muted-foreground">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

/** The menu's last line: one quiet button that puts every section back. */
export function FilterReset({ label, disabled, onReset }: { label: string; disabled: boolean; onReset: () => void }) {
  return (
    <div className="mt-1.5 border-t border-border-subtle pt-2 pl-0.5">
      <button
        type="button"
        disabled={disabled}
        onClick={onReset}
        className="cursor-pointer rounded text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50"
      >
        {label}
      </button>
    </div>
  );
}
