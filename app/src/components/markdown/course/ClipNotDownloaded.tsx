import type { Lecture } from "@/lib/db";
import { cn } from "@/lib/utils";
import { ClipCaption } from "./ClipCaption";
import { ClipFrame, FIGURE_WIDTH } from "./ClipFrame";
import { ClipMissing } from "./ClipMissing";
import type { ClipItem } from "./refs";

/**
 * A clip of a lecture with no video on disk: the clip's figure, the size of
 * a playable one, its frame holding Download video (`ClipMissing`). Once the
 * file lands `ClipCase` draws `ClipFigure` in its place, at rest.
 */
export function ClipNotDownloaded({ item, lecture }: { item: ClipItem; lecture: Lecture }) {
  const clip = item.ref;

  return (
    <figure data-clip-figure data-clip-missing className={cn("@container/clip my-3", FIGURE_WIDTH)}>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <ClipFrame>
          <ClipMissing clip={clip} lecture={lecture} />
        </ClipFrame>
        <ClipCaption clip={clip} lecture={lecture} />
      </div>
    </figure>
  );
}
