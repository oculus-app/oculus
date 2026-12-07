import { useMemo, useState, type ReactNode } from "react";
import type { Lecture } from "@/lib/db";
import { cuesBetween } from "@/lib/lectures/media";
import { introSecs } from "@/lib/lectures/timeline";
import { cn } from "@/lib/utils";
import { usePlayerPrefs } from "@/stores/lectures/playerPrefsStore";
import { ClipCaption } from "./ClipCaption";
import { ClipFrame, ClipPoster, FIGURE_WIDTH } from "./ClipFrame";
import { ClipPlayer } from "./ClipPlayer";
import { ClipQuote } from "./ClipQuote";
import type { ClipRef } from "./refs";
import { useClipPoster, useMediaUrl, useTranscriptCues } from "./useClipMedia";
import { clipVideoPath } from "./useRecording";

/**
 * One clip drawn in a reply: the frame (poster and Play at rest, the player
 * while `playing`), the caption row, and the transcript under them, every
 * part sized before anything loads. Whether it plays is the caller's
 * (`ClipFigure` for one clip, `ClipSet` for several sharing this frame).
 *
 * A new `clip` while playing re-seeks the same `<video>`: the player is keyed
 * by the file, so only a clip of another recording changes the source. The
 * poster stays over the player, with a spinner, until it has a frame of the
 * new stretch. `missing`, when given, is the frame's content instead.
 */
export function ClipStage({
  clip,
  lecture,
  playing,
  onPlay,
  missing,
  className,
}: {
  clip: ClipRef;
  /** Undefined while the row is not known yet: a black frame, Play waits. */
  lecture: Lecture | undefined;
  playing: boolean;
  onPlay: () => void;
  missing?: ReactNode;
  className?: string;
}) {
  const preferred = usePlayerPrefs((s) => s.mainSource);
  const path = lecture ? clipVideoPath(lecture, preferred) : null;
  const src = useMediaUrl(path);
  const poster = useClipPoster(missing ? null : (lecture?.id ?? null), clip.from);
  const transcript = lecture === undefined || !!lecture.transcript_path;
  const cues = useTranscriptCues(lecture?.transcript_path ?? null);
  const stretch = useMemo(() => (cues ? cuesBetween(cues, clip.from, clip.to) : []), [cues, clip.from, clip.to]);

  // The stretch the player last had a frame of, and its playhead: both count
  // only for the stretch in the frame, and readiness ends with playing.
  const shown = `${path}@${clip.from}`;
  const [readyFor, setReadyFor] = useState<string | null>(null);
  if (!playing && readyFor !== null) setReadyFor(null);
  const ready = playing && readyFor === shown;
  const [time, setTime] = useState<{ shown: string; at: number } | null>(null);
  const at = time?.shown === shown ? time.at : clip.from;

  return (
    <figure data-clip-figure className={cn("@container/clip", FIGURE_WIDTH, className)}>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <ClipFrame>
          {missing ?? (
            <>
              {playing && lecture && path && (
                <ClipPlayer
                  key={path}
                  src={src}
                  intro={introSecs(lecture)}
                  from={clip.from}
                  to={clip.to}
                  onTime={(t) => setTime({ shown, at: t })}
                  onReady={() => setReadyFor(shown)}
                />
              )}
              {!ready && (
                <ClipPoster
                  poster={poster}
                  seconds={clip.to - clip.from}
                  waiting={playing}
                  onPlay={path ? onPlay : undefined}
                />
              )}
            </>
          )}
        </ClipFrame>
        <ClipCaption clip={clip} lecture={lecture} />
      </div>
      {transcript && <ClipQuote cues={stretch} from={clip.from} at={at} playing={ready} />}
    </figure>
  );
}
