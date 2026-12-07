import { useMemo } from "react";
import { fmtClockSecs, spanAt, type Cue } from "@/lib/lectures/media";
import { cn } from "@/lib/utils";

/** Cues joined for the two lines shown; more than fit, so the clamp ends
 *  the second line. */
const SHOWN_CUES = 6;

/**
 * Under a clip's frame, two lines tall whatever it holds: at rest the
 * stretch's opening words in quotes with the lecture time they are said at,
 * and while it plays the cue being said and what follows. `cues` are the
 * stretch's (`cuesBetween`), in lecture seconds; none leaves the two lines
 * empty, so the figure keeps its height as they load.
 */
export function ClipQuote({ cues, from, at, playing }: { cues: Cue[]; from: number; at: number; playing: boolean }) {
  const starts = useMemo(() => cues.map((c) => c.start), [cues]);
  // At rest, the first cue said inside the stretch, not one cut at its start.
  const first = Math.max(0, cues.findIndex((c) => c.start >= from - 0.5));
  const i = playing ? Math.max(0, spanAt(starts, at)) : first;
  const cue = cues[i];
  const text = cues
    .slice(i, i + SHOWN_CUES)
    .map((c) => c.text)
    .join(" ");
  return (
    <div data-clip-quote className="mt-2 flex h-9 gap-2.5 px-3 text-[12.5px] leading-[18px]">
      {cue && (
        <>
          <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
            {fmtClockSecs(Math.floor(cue.start))}
          </span>
          <span className={cn("line-clamp-2", playing ? "text-foreground/85" : "text-muted-foreground")}>
            {playing ? text : `“${text}”`}
          </span>
        </>
      )}
    </div>
  );
}
