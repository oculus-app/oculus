import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChipRemove } from "../ChipRemove";

/** One clickable part of a {@link SentenceChip}: the operator or the value.
 *  A plain button, so it can be a popover's trigger. */
export function ChipPart({ className, ...rest }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "flex h-full min-w-0 cursor-pointer items-center gap-1.5 px-2 outline-none transition-colors",
        "hover:bg-surface focus-visible:bg-surface data-[state=open]:bg-surface",
        className,
      )}
    />
  );
}

const PART = "flex h-full min-w-0 items-center border-l border-border-subtle";

/**
 * An applied filter read as a sentence, `[icon] Field | operator | value | ×`,
 * on a 28px outline pill split by hairlines. The field is fixed text; `op` and
 * `value` are plain text or a {@link ChipPart} (a button that changes them),
 * so an operator that cannot change never looks clickable.
 */
export function SentenceChip({ icon, field, op, value, onRemove }: {
  icon: ReactNode;
  field: string;
  op: ReactNode;
  value: ReactNode;
  onRemove: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={`${field} filter`}
      className="flex h-7 min-w-0 max-w-full shrink-0 items-center overflow-hidden rounded-full border border-border bg-card text-[12.5px]"
    >
      <span className="flex h-full shrink-0 items-center gap-1.5 pr-2 pl-2.5 text-foreground">
        <span className="flex shrink-0 text-muted-foreground">{icon}</span>
        {field}
      </span>
      <span className={cn(PART, "shrink-0 text-muted-foreground")}>
        {typeof op === "string" ? <span className="px-2">{op}</span> : op}
      </span>
      <span className={cn(PART, "text-foreground")}>{value}</span>
      <span className="flex h-full shrink-0 items-center border-l border-border-subtle pr-1.5 pl-1">
        <ChipRemove label={`Remove the ${field} filter`} onRemove={onRemove} className="size-5 rounded-full" />
      </span>
    </div>
  );
}

/**
 * The applied filters on their own row under a toolbar, then Clear. Wraps on
 * a narrow pane rather than scrolling; the caller draws nothing when no
 * filter is applied, so there is never an empty band.
 */
export function SentenceChipRow({ children, onClear }: { children: ReactNode; onClear: () => void }) {
  return (
    <div role="group" aria-label="Applied filters" className="flex shrink-0 flex-wrap items-center gap-1.5 px-5 pb-2.5">
      {children}
      <button
        type="button"
        onClick={onClear}
        className="ml-1 h-7 cursor-pointer rounded-full px-1.5 text-[12.5px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        Clear
      </button>
    </div>
  );
}
