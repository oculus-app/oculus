import { Copyright, SkipForward } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * The intro's Skip pill: bottom-right in the frame, in Up Next's slot and on
 * its layer (`z-35`, over the bar's scrim), with Up Next's glass surface. It
 * shows for the whole intro, bar or not, lifted by a fixed translate while
 * the bar shows. The fill is how far the intro has played, drawn as the
 * pill's own background: WebKit doesn't clip a child with an animating
 * transform to `overflow-hidden` rounded corners.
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
            "absolute bottom-3 right-3 z-35 inline-flex h-8 items-center gap-1.5 rounded-full pl-3 pr-3.5",
            "border border-white/15 bg-black/80 text-[13px] font-semibold text-white shadow-2xl shadow-black/60 backdrop-blur-md",
            "bg-linear-to-r from-white/16 to-white/16 bg-no-repeat",
            "[transition:translate_200ms_ease-out,background-size_300ms_linear] motion-reduce:[transition:translate_200ms_ease-out]",
            liftedAbove && "-translate-y-17",
          )}
          style={{ backgroundSize: `${progress * 100}% 100%` }}
        >
          <SkipForward size={13} weight="fill" />
          Skip intro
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
