import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CalEvent } from "@/lib/planning/calendar";
import { EventCard } from "./EventCard";

/** The detail card behind every chip in every view (`EventCard`). Controlled
 *  so the card can close itself before an edit dialog or a page opens. */
export function EventPopover({
  event,
  tooltip,
  children,
}: {
  event: CalEvent;
  /** Optional tooltip for icon-only triggers (e.g. a rail chip). */
  tooltip?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = <PopoverTrigger asChild>{children}</PopoverTrigger>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <PopoverContent side="right" align="start" className="w-80 p-0">
        <EventCard event={event} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
