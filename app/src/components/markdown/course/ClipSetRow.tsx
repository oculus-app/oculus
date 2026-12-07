import { useMemo } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import { LengthBadge } from "@/components/studio/videos/VideoFacts";
import type { Lecture } from "@/lib/db";
import { lectureShortLabel } from "@/lib/lectures/format";
import { cuesBetween, fmtRange } from "@/lib/lectures/media";
import { cn } from "@/lib/utils";
import type { ClipRef } from "./refs";
import { useClipPoster, useTranscriptCues } from "./useClipMedia";
import { clipVideoPath } from "./useRecording";

/** `.md-compact` caps a reply's pictures at 16rem; the thumbnail fills its box. */
const NO_CAP = { maxHeight: "none" } as const;

/** Cues joined for the one line shown; more than fit, so it ends cut. */
const SHOWN_CUES = 3;

/**
 * One clip of a set's list, a single button 62px tall whatever has loaded:
 * the frame at the stretch's start with its length (a download mark for a
 * lecture with no video on disk), the agent's caption, "Lecture 14 ·
 * 43:21–46:10", and the stretch's opening words. The row in the frame is
 * filled and its thumbnail ringed; while it plays, bars cover the length.
 */
export function ClipSetRow({
  clip,
  lecture,
  current,
  playing,
  onPick,
}: {
  clip: ClipRef;
  lecture: Lecture | undefined;
  current: boolean;
  playing: boolean;
  onPick: () => void;
}) {
  const label = lecture ? lectureShortLabel(lecture.title) : null;
  const title = clip.caption || label;
  const range = fmtRange(clip.from, clip.to);
  const meta = label && label !== title ? `${label} · ${range}` : range;
  const cues = useTranscriptCues(lecture?.transcript_path ?? null);
  const opening = useMemo(() => {
    const stretch = cues ? cuesBetween(cues, clip.from, clip.to) : [];
    const first = Math.max(0, stretch.findIndex((c) => c.start >= clip.from - 0.5));
    return stretch
      .slice(first, first + SHOWN_CUES)
      .map((c) => c.text)
      .join(" ");
  }, [cues, clip.from, clip.to]);

  return (
    <button
      type="button"
      data-clip-row
      aria-current={current || undefined}
      onClick={onPick}
      className={cn(
        "flex h-[62px] w-full items-center gap-2.5 rounded-lg px-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        current ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      <RowThumb clip={clip} lecture={lecture} current={current} playing={playing} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "h-[18px] truncate text-[13px] leading-[18px]",
            current ? "font-medium text-foreground" : "text-foreground/85",
          )}
        >
          {title}
        </span>
        <span className="h-4 truncate text-[11.5px] leading-4 text-muted-foreground tabular-nums">{meta}</span>
        <span className="h-4 truncate text-[12px] leading-4 text-muted-foreground/85">
          {opening && `“${opening}”`}
        </span>
      </span>
    </button>
  );
}

/** The row's 64×36 picture of the clip. */
function RowThumb({
  clip,
  lecture,
  current,
  playing,
}: {
  clip: ClipRef;
  lecture: Lecture | undefined;
  current: boolean;
  playing: boolean;
}) {
  const onDisk = !!lecture && !!clipVideoPath(lecture, 1);
  const poster = useClipPoster(onDisk ? lecture.id : null, clip.from);
  if (lecture && !onDisk)
    return (
      <span className="flex h-9 w-16 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface text-muted-foreground">
        <DownloadSimple size={14} />
      </span>
    );
  return (
    <span className={cn("relative flex h-9 w-16 shrink-0 overflow-hidden rounded-md bg-black", current && "ring-2 ring-brand")}>
      {poster && <img src={poster} alt="" draggable={false} style={NO_CAP} className="size-full object-cover" />}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-black/10 ring-inset dark:ring-white/10" />
      {playing ? (
        <span className="absolute inset-0 flex items-center justify-center gap-[2px] bg-black/50">
          <i className="block h-2 w-[3px] rounded-full bg-white" />
          <i className="block h-3 w-[3px] rounded-full bg-white" />
          <i className="block h-1.5 w-[3px] rounded-full bg-white" />
        </span>
      ) : (
        <span className="absolute right-0.5 bottom-0.5 flex origin-bottom-right scale-90">
          <LengthBadge seconds={clip.to - clip.from} />
        </span>
      )}
    </span>
  );
}
