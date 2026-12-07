import { useCallback, useMemo, useState } from "react";
import { useOneInlinePlayer } from "@/components/harness/video/useOneInlinePlayer";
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
 * A lecture clip drawn in a reply: the frame (poster and Play at rest, the
 * player once Play is pressed), the caption row, and the transcript under
 * them. Every part's size is set before anything loads, so the figure is
 * its final height on first paint and the same at rest and playing.
 *
 * `lecture` undefined is a row not known yet: the frame is black and Play
 * waits, the caption row holds the caption and stretch, and the quote's two
 * lines are kept, as most lectures have a transcript. The figure goes back
 * to rest when another inline player in its pane starts
 * (`useOneInlinePlayer`); a row the timeline detaches pauses it.
 */
export function ClipFigure({ clip, lecture }: { clip: ClipRef; lecture: Lecture | undefined }) {
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [at, setAt] = useState(clip.from);
  const rest = useCallback(() => {
    setPlaying(false);
    setReady(false);
  }, []);
  useOneInlinePlayer(playing, rest);

  const preferred = usePlayerPrefs((s) => s.mainSource);
  const path = lecture ? clipVideoPath(lecture, preferred) : null;
  const src = useMediaUrl(path);
  const poster = useClipPoster(lecture?.id ?? null, clip.from);
  const transcript = lecture === undefined || !!lecture.transcript_path;
  const cues = useTranscriptCues(lecture?.transcript_path ?? null);
  const stretch = useMemo(() => (cues ? cuesBetween(cues, clip.from, clip.to) : []), [cues, clip.from, clip.to]);

  return (
    <figure data-clip-figure className={cn("@container/clip my-3", FIGURE_WIDTH)}>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <ClipFrame>
          {playing && lecture && path && (
            <ClipPlayer
              key={path}
              src={src}
              intro={introSecs(lecture)}
              from={clip.from}
              to={clip.to}
              onTime={setAt}
              onReady={() => setReady(true)}
            />
          )}
          {!(playing && ready) && (
            <ClipPoster
              poster={poster}
              seconds={clip.to - clip.from}
              waiting={playing}
              onPlay={path ? () => setPlaying(true) : undefined}
            />
          )}
        </ClipFrame>
        <ClipCaption clip={clip} lecture={lecture} />
      </div>
      {transcript && <ClipQuote cues={stretch} from={clip.from} at={at} playing={playing && ready} />}
    </figure>
  );
}
