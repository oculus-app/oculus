import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

const FOCUS_KEYS = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);

/** The last thing the student did was move focus with the keyboard: Tab, or
 *  an arrow in a group that roves. Anything else since (a click, Escape,
 *  Enter) means a focus that follows was handed over, not travelled to. */
let focusByKey = false;

/** Watches the document for as long as a provider is mounted. */
function watchFocusKeys() {
  const onKey = (e: KeyboardEvent) => void (focusByKey = FOCUS_KEYS.has(e.key));
  const onPointer = () => void (focusByKey = false);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
  return () => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onPointer, true);
  };
}

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  React.useEffect(watchFocusKeys, []);
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

/**
 * Opens on hover and on keyboard focus. Focus that a closing menu, popover
 * or dialog hands back to its trigger opens nothing: Radix would open on any
 * focus, and the tooltip then stays up until the trigger blurs.
 */
function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      {...props}
      onFocus={(event) => {
        onFocus?.(event);
        // Radix skips its own handler for a prevented event.
        if (!focusByKey) event.preventDefault();
      }}
    />
  );
}

/**
 * `max-w-64` + `break-words` are deliberate — see docs/ui.md; don't restore
 * stock. No `text-balance`: it pulls lines in after the width is pinned at the
 * cap, leaving a wide bubble around short lines.
 */
function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "popup-motion z-50 w-fit max-w-64 rounded-md bg-foreground px-3 py-1.5 text-xs break-words text-background",
          className,
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
