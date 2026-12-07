import type { ReactNode } from "react";
import { CircleNotch, Play } from "@phosphor-icons/react";
import { LengthBadge } from "@/components/studio/videos/VideoFacts";

/** A course figure's width: a 16:9 frame as tall as a reply's inline
 *  picture may be (`.md-compact img`'s 16rem, 320px at 100%), and no wider
 *  than the column. Set in CSS, so the box is its size before anything loads. */
export const FIGURE_WIDTH = "w-full max-w-[571px]";

/** `.md-compact` caps a reply's pictures at 16rem, unlayered; the poster
 *  fills its frame instead. */
const NO_CAP = { maxHeight: "none" } as const;

/**
 * A clip's frame: a black 16:9 box whose size comes from CSS alone, the same
 * at rest, while the player loads and while it plays. What it holds is the
 * caller's: the poster, the player, or both, the poster over the player
 * until the player has a frame to show.
 */
export function ClipFrame({ children }: { children: ReactNode }) {
  return (
    <div data-clip-frame className="relative aspect-video w-full overflow-hidden bg-black">
      {children}
    </div>
  );
}

/**
 * The frame at rest: the recording's frame at the stretch's start, a Play
 * button over its middle and the stretch's length in the corner. While the
 * player loads under it (`waiting`) it is a still with a spinner, and takes
 * no clicks. A missing `poster` leaves the frame black.
 */
export function ClipPoster({
  poster,
  seconds,
  waiting = false,
  onPlay,
}: {
  poster: string | null | undefined;
  seconds: number;
  waiting?: boolean;
  /** Absent while there is nothing to play yet. */
  onPlay?: () => void;
}) {
  const body = (
    <>
      {poster && (
        <img
          src={poster}
          alt=""
          draggable={false}
          style={NO_CAP}
          className="absolute inset-0 block size-full object-cover"
        />
      )}
      <span className="absolute top-1/2 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur-sm transition-colors group-hover:bg-black/75">
        {waiting ? (
          <CircleNotch size={22} className="animate-spin" />
        ) : (
          <Play size={22} weight="fill" className="translate-x-px" />
        )}
      </span>
      <span className="absolute right-2 bottom-2 flex">
        <LengthBadge seconds={seconds} />
      </span>
    </>
  );
  if (waiting || !onPlay)
    return (
      <div data-clip-poster className="absolute inset-0 z-40">
        {body}
      </div>
    );
  return (
    <button
      type="button"
      data-clip-poster
      aria-label="Play clip"
      onClick={onPlay}
      className="group absolute inset-0 z-40 block cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {body}
    </button>
  );
}
