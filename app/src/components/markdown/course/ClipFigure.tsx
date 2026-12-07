import { useCallback, useState } from "react";
import { useOneInlinePlayer } from "@/components/harness/video/useOneInlinePlayer";
import type { Lecture } from "@/lib/db";
import { ClipStage } from "./ClipStage";
import type { ClipRef } from "./refs";

/**
 * A lecture clip drawn in a reply: `ClipStage` with its own Play. The figure
 * is its final height on first paint and the same at rest and playing.
 *
 * `lecture` undefined is a row not known yet: the frame is black and Play
 * waits, the caption row holds the caption and stretch, and the quote's two
 * lines are kept, as most lectures have a transcript. The figure goes back
 * to rest when another inline player in its pane starts
 * (`useOneInlinePlayer`); a row the timeline detaches pauses it.
 */
export function ClipFigure({ clip, lecture }: { clip: ClipRef; lecture: Lecture | undefined }) {
  const [playing, setPlaying] = useState(false);
  const rest = useCallback(() => setPlaying(false), []);
  useOneInlinePlayer(playing, rest);
  return <ClipStage clip={clip} lecture={lecture} playing={playing} onPlay={() => setPlaying(true)} className="my-3" />;
}
