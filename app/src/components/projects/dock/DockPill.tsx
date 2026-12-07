import type { CSSProperties } from "react";
import { Chat } from "@phosphor-icons/react";
import { useTabId } from "@/components/tabs/TabContext";
import { KeyCap } from "@/components/ui/KeyCap";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dockPillLabel } from "@/lib/planning/dockContext";
import { shortcut } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { EMPTY_SELECTED, useDockStore } from "@/stores/planning/dockStore";
import { useCardWaiting } from "./usePendingChange";

/**
 * The closed dock at the pane's bottom right: a 44px pill with the Chat glyph,
 * its words and the ⌘J key cap, turning into a 44px round button under 46rem
 * of pane (`@container/dockpane`), or under 64rem with a count badge while rows
 * are selected so it never meets `SelectionBar`. It stays at the corner
 * wherever the panel was left, a fixed target for the pointer and the key. A
 * brand dot on the glyph says a card waits in its thread.
 */
export function DockPill({ onOpen }: { onOpen: () => void }) {
  const pane = useTabId();
  const count = useDockStore((s) => (s.selected[pane] ?? EMPTY_SELECTED).length);
  const hasSelection = count > 0;
  const label = dockPillLabel(count);
  const key = shortcut("mod+J");
  const waiting = useCardWaiting();
  return (
    <div
      data-state="open"
      style={{ "--popup-origin": "bottom right" } as CSSProperties}
      className="popup-motion absolute right-4 bottom-5 z-20 flex @max-[46rem]/dockpane:right-3"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-dock="closed"
            aria-label={label}
            onClick={onOpen}
            className={cn(
              "pointer-events-auto relative flex h-11 cursor-pointer items-center gap-2 rounded-full border bg-popover pr-2 pl-3.5 text-[13px] shadow-lg outline-none transition-colors hover:bg-surface focus-visible:ring-[3px] focus-visible:ring-ring/50",
              hasSelection
                ? "border-brand/50 text-foreground @max-[64rem]/dockpane:w-11 @max-[64rem]/dockpane:justify-center @max-[64rem]/dockpane:px-0"
                : "border-border text-muted-foreground hover:text-foreground @max-[46rem]/dockpane:w-11 @max-[46rem]/dockpane:justify-center @max-[46rem]/dockpane:px-0",
            )}
          >
            <span className="relative flex shrink-0">
              <Chat size={16} weight={hasSelection ? "fill" : "regular"} className={cn(hasSelection && "text-brand")} />
              {waiting && <span data-waiting className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand ring-2 ring-popover" />}
            </span>
            <span
              className={cn(
                "whitespace-nowrap",
                hasSelection ? "@max-[64rem]/dockpane:sr-only" : "@max-[46rem]/dockpane:sr-only",
              )}
            >
              {hasSelection ? (
                <>
                  Ask about <span className="font-semibold tabular-nums">{count}</span>{" "}
                  {count === 1 ? "task" : "tasks"}
                </>
              ) : (
                label
              )}
            </span>
            <KeyCap className={cn("ml-1", hasSelection ? "@max-[64rem]/dockpane:hidden" : "@max-[46rem]/dockpane:hidden")}>
              {key}
            </KeyCap>
            {hasSelection && (
              <span
                aria-hidden
                data-dock-badge
                className="pointer-events-none absolute -top-1 -right-1 hidden h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-[11px] leading-none font-semibold text-brand-foreground tabular-nums @max-[64rem]/dockpane:flex"
              >
                {count}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">
          {waiting ? "A card is waiting in the chat" : label} · {key}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
