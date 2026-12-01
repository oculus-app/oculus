import { useState, type ReactNode } from "react";
import { CaretDown, GraduationCap, Target } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SessionMode } from "@/lib/harness";

const MODE = { learn: { label: "Learn", Icon: GraduationCap }, practice: { label: "Practice", Icon: Target } };

/**
 * The session's one control, in the bar above the message box: a chip naming
 * the mode and the place, opening the session's details (`body`) with End
 * session at their foot, so ending takes two presses. `open` is the caller's,
 * which closes it when a row in it opens something.
 */
export function SessionHeader({
  mode,
  place,
  locked,
  open,
  onOpenChange,
  onEnd,
  body,
}: {
  mode: SessionMode;
  /** `sessionPlace`; empty where the session has not said. */
  place: string;
  locked: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEnd: () => void;
  body: ReactNode;
}) {
  const { label, Icon } = MODE[mode];
  const [ending, setEnding] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setEnding(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${[label, place].filter(Boolean).join(", ")}: session details`}
          className="flex h-6 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-muted pr-2 pl-2.5 text-xs font-medium text-brand tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring/25"
        >
          <Icon size={14} aria-hidden />
          {[label, place].filter(Boolean).join(" · ")}
          <CaretDown size={10} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={8} className="w-[280px] p-1.5">
        {body}
        <div className="-mx-1.5 mt-1.5 flex items-center gap-2 border-t border-border-subtle px-3 pt-2 pb-0.5">
          <span className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
            {ending ? "The tutor wraps up and writes a summary." : "Finished for now?"}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={locked}
            onClick={() => {
              onEnd();
              onOpenChange(false);
            }}
            onPointerEnter={() => setEnding(true)}
            onPointerLeave={() => setEnding(false)}
            onFocus={() => setEnding(true)}
            onBlur={() => setEnding(false)}
          >
            End session
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
