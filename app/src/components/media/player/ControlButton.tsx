import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A control-bar button. Not shadcn `Button`: its ghost hover (`accent`)
 *  vanishes on video. `surface="pane"` is the same button on the app's own
 *  ground (a sound has no frame), in its tokens. */
export function ControlButton({
  label,
  ariaLabel = label,
  onClick,
  disabled,
  active,
  surface = "scrim",
  children,
}: {
  label: string;
  ariaLabel?: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  surface?: "scrim" | "pane";
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-pressed={active}
          className={cn(
            "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full",
            "transition-colors disabled:pointer-events-none disabled:opacity-40",
            surface === "pane"
              ? "text-foreground hover:bg-accent"
              : ["hover:bg-white/15 hover:text-white", active ? "text-white" : "text-white/85"],
          )}
        >
          {children}
          {/* An "on" mark: on a frame a lit icon reads the same as an unlit one. */}
          {active && (
            <span className={cn("absolute bottom-[3px] h-[2px] w-3.5 rounded-full", surface === "pane" ? "bg-foreground" : "bg-white")} />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
