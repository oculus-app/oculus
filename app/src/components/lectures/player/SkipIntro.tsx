import { Copyright, SkipForward } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * The intro's Skip pill: bottom-right in the frame, in Up Next's slot and on
 * its layer (`z-35`, over the bar's scrim), with Up Next's glass surface. It
 * shows for the whole intro, bar or not, lifted by a fixed translate while
 * the bar shows. The fill is how far the intro has played.
 */
export function SkipIntro({
  progress,
  liftedAbove,
  onSkip,
}: {
  /** How far through the intro, 0–1. */
  progress: number;
  /** The control bar shows, so the pill sits above it. */
  liftedAbove: boolean;
  onSkip: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onSkip}
          className={cn(
            "absolute bottom-3 right-3 z-35 inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-full pl-3 pr-3.5",
            "border border-white/15 bg-black/80 text-[13px] font-semibold text-white shadow-2xl shadow-black/60 backdrop-blur-md",
            "transition-transform will-change-transform duration-200",
            liftedAbove && "-translate-y-17",
          )}
        >
          <span
            aria-hidden
            className="absolute inset-0 origin-left bg-white/16 transition-transform duration-300 ease-linear motion-reduce:transition-none"
            style={{ transform: `scaleX(${progress})` }}
          />
          <SkipForward size={13} weight="fill" className="relative" />
          <span className="relative">Skip intro</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>Skip intro (→)</TooltipContent>
    </Tooltip>
  );
}

/** Where the source switcher sits, while the intro plays: a label, not a
 *  control. */
export function IntroLabel({ visible }: { visible: boolean }) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute left-2 top-2 z-20 flex h-7 select-none items-center gap-1.5 rounded-full pl-2 pr-2.5",
        "border border-white/15 bg-black/55 text-[11px] font-medium text-white/85 backdrop-blur-xl",
        "transition-opacity will-change-[opacity] duration-150",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      <Copyright size={13} />
      Copyright notice
    </div>
  );
}
