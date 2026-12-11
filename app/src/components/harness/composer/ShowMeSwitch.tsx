import { memo, useEffect } from "react";
import { MonitorPlay } from "@phosphor-icons/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useShowMe } from "@/stores/chat/showMeStore";

/** Off is a ghost like the settings button beside it; on takes an active
 *  skill pill's look: brand tint, brand border, filled glyph. */
const PILL =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground outline-none transition-[background-color,color,border-color,transform] duration-100 hover:bg-accent hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/45 active:scale-[0.97] aria-checked:border-brand/45 aria-checked:bg-brand-muted aria-checked:text-brand aria-checked:hover:bg-[color-mix(in_srgb,var(--color-brand)_16%,var(--color-card))] aria-checked:hover:text-brand aria-checked:focus-visible:border-ring";

/**
 * Show me (`stores/chat/showMeStore.ts`): the student's switch for whether
 * answers show the slide and lecture clips they rest on. A 24px pill after
 * the full composer's settings button, its label dropped below a 26rem row
 * (the row is the `@container/controls`); `compact` is the compact bar's
 * icon pill, as tall as its other buttons. Space or Enter flips it; there is
 * no shortcut.
 */
export const ShowMeSwitch = memo(function ShowMeSwitch({ compact = false }: { compact?: boolean }) {
  const on = useShowMe((s) => s.on);
  const load = useShowMe((s) => s.load);
  const set = useShowMe((s) => s.set);
  useEffect(() => void load(), [load]);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Show me"
          data-show-me
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void set(!on)}
          className={cn(
            PILL,
            compact
              ? "size-8"
              : "h-6 gap-1 pr-2 pl-1.5 text-xs @max-[26rem]/controls:w-6 @max-[26rem]/controls:p-0",
          )}
        >
          <MonitorPlay weight={on ? "fill" : "regular"} className={compact ? "size-4" : "size-3.5"} aria-hidden />
          {!compact && <span className="@max-[26rem]/controls:sr-only">Show me</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <span className="block">Show the slide and lecture clips in answers</span>
        <span className="block opacity-65">From your next message</span>
      </TooltipContent>
    </Tooltip>
  );
});
