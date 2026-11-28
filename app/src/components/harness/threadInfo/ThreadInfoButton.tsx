import { Info } from "@phosphor-icons/react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { GAP } from "./layout";
import { ThreadInfoCard, type ThreadInfoProps } from "./ThreadInfoCard";
import type { ThreadInfoState } from "./useThreadInfo";

/**
 * The button floating in the chat area's top right corner. With room in the
 * pane it shows or hides the floating card under it (remembered); without,
 * it opens the same card as its popover, where the floating card would be.
 */
export function ThreadInfoButton({ info, ...card }: ThreadInfoProps & { info: ThreadInfoState }) {
  const pressed = info.floats ? info.shown : info.popoverOpen;
  const name = card.session ? "Session panel" : "Thread info";
  const what = card.session ? "session panel" : "thread info";
  return (
    <Popover open={!info.floats && info.popoverOpen} onOpenChange={info.setPopoverOpen}>
      <Tooltip>
        <PopoverAnchor asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-thread-info-toggle
              aria-label={info.floats ? `${info.shown ? "Hide" : "Show"} ${what}` : name}
              {...(info.floats ? { "aria-pressed": info.shown } : { "aria-expanded": info.popoverOpen, "aria-haspopup": "dialog" as const })}
              onClick={info.toggle}
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors",
                pressed
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-sidebar-item-hover hover:text-foreground",
              )}
            >
              <Info size={16} />
            </button>
          </TooltipTrigger>
        </PopoverAnchor>
        <TooltipContent side="bottom">{name}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        side="bottom"
        // Where the floating card sits: `GAP` under the button, right edges
        // aligned. The pill's padding is outside the anchor.
        sideOffset={GAP + 2}
        alignOffset={-2}
        collisionPadding={GAP}
        // Focus goes to the card, not its first row, which would look hovered.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="region"]')?.focus();
        }}
        // The button and the session chip toggle it; a press there is not a
        // press outside.
        onInteractOutside={(e) => {
          if ((e.target as Element).closest?.("[data-thread-info-toggle]")) e.preventDefault();
        }}
        className="w-auto rounded-2xl border-0 bg-transparent p-0 shadow-none"
      >
        <ThreadInfoCard {...card} onHeight={info.onCardHeight} onOpened={() => info.setPopoverOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
