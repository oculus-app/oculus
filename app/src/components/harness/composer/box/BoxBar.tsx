import { memo, type ReactNode } from "react";
import { ArrowsInSimple, ArrowsOutSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const ExpandButton = memo(function ExpandButton({
  expanded,
  onToggle,
  className = "ml-auto",
}: {
  expanded: boolean;
  onToggle: () => void;
  /** Where it sits: the end of its row, unless placed. */
  className?: string;
}) {
  const label = expanded ? "Collapse" : "Expand";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          aria-pressed={expanded}
          onClick={onToggle}
          className={cn("shrink-0 text-muted-foreground", className)}
        >
          {expanded ? <ArrowsInSimple /> : <ArrowsOutSimple />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
});

/** The slim row over a written answer's part: its heading. */
export function BoxBar({ children }: { children: ReactNode }) {
  return <div className="flex h-6 min-w-0 shrink-0 items-center gap-1">{children}</div>;
}
