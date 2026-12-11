import { SidebarSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Lecture } from "@/lib/db";
import { fileReferenceAppearance } from "@/lib/files/referenceAppearance";
import { cn } from "@/lib/utils";
import { fmtLectureDate, lectureShortLabel } from "@/lib/lectures/format";
import { fmtClockSecs, fmtRange } from "@/lib/lectures/media";
import { copyClipLink, openClipLecture } from "./actions";
import { ClipMenu } from "./ClipMenu";
import type { ClipRef } from "./refs";

/**
 * Under a clip's frame: the lecture glyph in the lecture chip's tone, the
 * agent's caption, then "Lecture 14 · Wed 21 Aug · 43:21–46:10" (the date
 * only where the figure is 30rem wide or more), Open beside and the ⋯ menu.
 * The caption gives way first. Until the lecture row is known it holds the
 * caption and the stretch alone.
 */
export function ClipCaption({ clip, lecture }: { clip: ClipRef; lecture: Lecture | null | undefined }) {
  const label = lecture ? lectureShortLabel(lecture.title) : null;
  const title = clip.caption || label;
  const start = fmtClockSecs(Math.floor(clip.from));
  const { Icon, tone } = fileReferenceAppearance({ category: null, filename: "" }, clip.folder);
  return (
    <figcaption className="flex h-10 items-center gap-2 border-t border-border-subtle pr-1.5 pl-3">
      <Icon size={15} weight="fill" aria-hidden className={cn("shrink-0", tone)} />
      {title && <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{title}</span>}
      <span className="shrink-0 text-[12px] whitespace-nowrap text-muted-foreground tabular-nums">
        {label && label !== title && `${label} · `}
        {lecture && <span className="hidden @[30rem]/clip:inline">{fmtLectureDate(lecture.date)} · </span>}
        {fmtRange(clip.from, clip.to)}
      </span>
      <span className="flex-1" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Open lecture beside the chat"
            className="size-7 text-muted-foreground"
            onClick={(e) => openClipLecture(clip, e.metaKey || e.ctrlKey)}
          >
            <SidebarSimple size={15} className="scale-x-[-1]" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Open lecture at {start}</TooltipContent>
      </Tooltip>
      <ClipMenu at={start} onOpenLecture={() => openClipLecture(clip)} onCopyLink={() => copyClipLink(clip)} />
    </figcaption>
  );
}
