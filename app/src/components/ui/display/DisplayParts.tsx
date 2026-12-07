import { type ComponentProps, type ReactNode } from "react";
import { CaretDown, SlidersHorizontal, type Icon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { ToolbarKey } from "@/components/ui/layout/PageToolbar";
import { cn } from "@/lib/utils";

/**
 * The parts every Display menu is built from (Tasks', Projects', Calendar's):
 * the toolbar pill, a labelled row, a segmented choice and the reset line.
 */

/** The outline "Display" pill; `shortcut` replaces the caret with its key. */
export function DisplayButton({ shortcut, className, ...rest }: ComponentProps<typeof Button> & { shortcut?: string }) {
  return (
    <Button variant="outline" size="sm" {...rest} className={cn("shrink-0 gap-1.5 font-normal", className)}>
      <SlidersHorizontal size={13} className="text-muted-foreground" />
      Display
      {shortcut ? <ToolbarKey>{shortcut}</ToolbarKey> : <CaretDown size={10} weight="bold" className="text-muted-foreground" />}
    </Button>
  );
}

export type DisplayOption<T> = { value: T; label: string; icon?: Icon };

/** A pill of a few choices, as radios. */
export function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: ReadonlyArray<DisplayOption<T>>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5 rounded-full bg-secondary p-0.5">
      {options.map(({ value: option, label: name, icon: Glyph }) => {
        const selected = value === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option)}
            className={cn(
              "flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium outline-none transition-[color,background-color,box-shadow]",
              "focus-visible:ring-[3px] focus-visible:ring-ring/50",
              selected ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Glyph && <Glyph size={12} />}
            {name}
          </button>
        );
      })}
    </div>
  );
}

/** One setting: its label on the left, the control on the right. */
export function DisplayRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 px-1">
      <span className="min-w-0">
        <span className="block text-[12.5px] text-foreground">{label}</span>
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

/** The menu's last line: puts every setting back, disabled while they are. */
export function DisplayReset({ disabled, onReset }: { disabled: boolean; onReset: () => void }) {
  return (
    <div className="mt-1.5 border-t border-border-subtle pt-2 pl-1">
      <button
        type="button"
        disabled={disabled}
        onClick={onReset}
        className="cursor-pointer rounded disabled:cursor-default disabled:opacity-50 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        Reset defaults
      </button>
    </div>
  );
}
