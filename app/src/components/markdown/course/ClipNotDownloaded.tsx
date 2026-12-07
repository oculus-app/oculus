import { useMemo } from "react";
import type { Lecture } from "@/lib/db";
import { cuesBetween } from "@/lib/lectures/media";
import { cn } from "@/lib/utils";
import { ClipCaption } from "./ClipCaption";
import { ClipFrame, FIGURE_WIDTH } from "./ClipFrame";
import { ClipMissing } from "./ClipMissing";
import { ClipQuote } from "./ClipQuote";
import type { ClipItem } from "./refs";
import { useTranscriptCues, useTranscriptPath } from "./useClipMedia";

/**
 * A clip of a lecture with no video on disk: the clip's figure, the size of
 * a playable one, its frame holding Download video (`ClipMissing`). Once the
 * file lands `ClipCase` draws `ClipFigure` in its place, at rest.
 *
 * The quote reads the transcript a sync brought, or one fetched now for a
 * row with none; its two lines are kept while that is asked, and go when
 * the lecture has no transcript.
 */
export function ClipNotDownloaded({ item, lecture }: { item: ClipItem; lecture: Lecture }) {
  const clip = item.ref;
  const path = useTranscriptPath(lecture);
  const cues = useTranscriptCues(path ?? null);
  const stretch = useMemo(() => (cues ? cuesBetween(cues, clip.from, clip.to) : []), [cues, clip.from, clip.to]);

  return (
    <figure data-clip-figure data-clip-missing className={cn("@container/clip my-3", FIGURE_WIDTH)}>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <ClipFrame>
          <ClipMissing clip={clip} lecture={lecture} />
        </ClipFrame>
        <ClipCaption clip={clip} lecture={lecture} />
      </div>
      {path !== null && <ClipQuote cues={stretch} from={clip.from} at={clip.from} playing={false} />}
    </figure>
  );
}
