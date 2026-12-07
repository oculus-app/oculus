import type { CSSProperties } from "react";
import { Chat } from "@phosphor-icons/react";
import { KeyCap } from "@/components/ui/KeyCap";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { shortcut } from "@/lib/platform";
import { useCardWaiting } from "./usePendingChange";

const LABEL = "Ask about your tasks";

/**
 * The closed dock at the pane's bottom right: a 44px pill with the Chat glyph,
 * its words and the ⌘J key cap, a 44px round button under 46rem of pane
 * (`@container/dockpane`). It stays at the corner wherever the panel was
 * left, a fixed target for the pointer and the key. A brand dot on the glyph
 * says a card waits in its thread.
 */
export function DockPill({ onOpen }: { onOpen: () => void }) {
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
            aria-label={LABEL}
            onClick={onOpen}
            className="pointer-events-auto flex h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-popover pr-2 pl-3.5 text-[13px] text-muted-foreground shadow-lg outline-none transition-colors hover:bg-surface hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 @max-[46rem]/dockpane:w-11 @max-[46rem]/dockpane:justify-center @max-[46rem]/dockpane:px-0"
          >
            <span className="relative flex shrink-0">
              <Chat size={16} />
              {waiting && <span data-waiting className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand ring-2 ring-popover" />}
            </span>
            <span className="whitespace-nowrap @max-[46rem]/dockpane:sr-only">{LABEL}</span>
            <KeyCap className="ml-1 @max-[46rem]/dockpane:hidden">{key}</KeyCap>
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">
          {waiting ? "A card is waiting in the chat" : LABEL} · {key}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
