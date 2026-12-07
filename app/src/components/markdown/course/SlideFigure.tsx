import { useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { SidebarSimple } from "@phosphor-icons/react";
import { fileTitle, openCitation, pathFile } from "@/lib/files/openFile";
import { fileReferenceAppearance } from "@/lib/files/referenceAppearance";
import { cn } from "@/lib/utils";
import { FIGURE_WIDTH } from "./ClipFrame";
import type { SlideRef } from "./refs";
import type { SlidePdf } from "./slidePages";
import { boxRatio, useNearScreen, useSlidePicture } from "./slidePicture";

/** `.md-compact` caps a reply's pictures at 16rem, unlayered; the page
 *  fills its box instead. */
const NO_CAP = { maxHeight: "none" } as const;

/**
 * A slide drawn in a reply: the PDF's page in a box as wide as a clip's
 * frame and the page's own shape (`boxRatio`), over a caption row like the
 * clip's. The whole figure is one link: a click opens the PDF beside the
 * chat at the page, ⌘-click in a tab, Enter from the keyboard.
 *
 * `pdf` undefined is a PDF not read yet: the box is 16:9 and empty. The
 * page is drawn once it is on screen (`useNearScreen`); until then the box
 * shows the figure's surface. A render that fails draws `fallback`.
 */
export function SlideFigure({ slide, pdf, fallback }: { slide: SlideRef; pdf: SlidePdf | undefined; fallback: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const near = useNearScreen(ref);
  const opened = pdf && pdf !== "missing" ? pdf : null;
  const size = opened?.pages[slide.page - 1];
  const picture = useSlidePicture(opened?.path ?? null, slide.page, size, near);

  const file = pathFile(slide.path);
  const title = fileTitle(file);
  const { Icon, tone } = fileReferenceAppearance(file, slide.path);
  const name = slide.caption || title;
  const open = (newTab: boolean) => openCitation({ path: slide.path, page: slide.page }, newTab);

  if (picture === "failed") return fallback;
  return (
    // A copied reply keeps the reference as the agent wrote it (`lib/markdown/selection.ts`).
    <figure ref={ref} data-slide-figure data-md={`![${slide.caption}](${slide.path}#page=${slide.page})`} className={cn("my-3", FIGURE_WIDTH)}>
      <div
        role="link"
        tabIndex={0}
        aria-label={`${slide.caption ? `${slide.caption}, ` : ""}${title} page ${slide.page}: open beside the chat`}
        onClick={(e: MouseEvent) => {
          if (window.getSelection()?.isCollapsed === false) return;
          open(e.metaKey || e.ctrlKey);
        }}
        onAuxClick={(e: MouseEvent) => {
          if (e.button !== 1) return;
          e.preventDefault();
          open(true);
        }}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          open(e.metaKey || e.ctrlKey);
        }}
        className="group block cursor-pointer overflow-hidden rounded-xl border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div data-slide-page className="relative w-full" style={{ aspectRatio: boxRatio(size) }}>
          {picture && (
            <img
              src={picture}
              alt=""
              draggable={false}
              decoding="sync"
              style={NO_CAP}
              className="absolute inset-0 block size-full object-contain"
            />
          )}
        </div>
        <figcaption className="flex h-10 items-center gap-2 border-t border-border-subtle pr-1.5 pl-3">
          <Icon size={15} weight="fill" aria-hidden className={cn("shrink-0", tone)} />
          <span className="min-w-0 shrink-[1000] truncate text-[13px] font-medium text-foreground">{name}</span>
          <span className="flex min-w-0 text-[12px] whitespace-nowrap text-muted-foreground">
            {name !== title && <span className="min-w-0 truncate">{title} ·&nbsp;</span>}
            <span className="shrink-0 tabular-nums">p. {slide.page}</span>
          </span>
          <span className="flex-1" />
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center text-muted-foreground transition-colors group-hover:text-foreground"
          >
            <SidebarSimple size={15} className="scale-x-[-1]" />
          </span>
        </figcaption>
      </div>
    </figure>
  );
}
