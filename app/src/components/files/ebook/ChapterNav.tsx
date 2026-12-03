import { useState } from "react";
import { CaretDown, CaretLeft, CaretRight, Check } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ChapterEntry } from "@/lib/ebook/commands";
import { cn } from "@/lib/utils";

/** "2 · Regular languages": a chapter by its place in the reading order. */
export const chapterLabel = (chapters: readonly ChapterEntry[], index: number) =>
  `${index + 1} · ${chapters[index]?.title ?? ""}`;

/**
 * The toolbar's ‹ chapter menu ›: Previous and Next, and the book's
 * chapters in a popover with the open one ticked.
 */
export function ChapterNav({
  chapters,
  index,
  onGo,
}: {
  chapters: readonly ChapterEntry[];
  index: number;
  onGo: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const prev = chapters[index - 1];
  const next = chapters[index + 1];
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <Button variant="ghost" size="icon-xs" aria-label="Previous chapter" title="Previous chapter" disabled={!prev} onClick={() => prev && onGo(prev.id)}>
        <CaretLeft />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="xs" className="min-w-0 max-w-72 text-[12px]" aria-label="Chapters">
            <span className="min-w-0 truncate font-semibold tabular-nums">{chapterLabel(chapters, index)}</span>
            <CaretDown className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="max-h-[min(60vh,28rem)] w-72 overflow-y-auto p-1">
          <div role="menu" aria-label="Chapters">
            {chapters.map((c, i) => (
              <button
                key={c.id}
                type="button"
                role="menuitemradio"
                aria-checked={i === index}
                onClick={() => {
                  setOpen(false);
                  if (i !== index) onGo(c.id);
                }}
                className={cn(
                  "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-[12.5px] outline-none hover:bg-accent focus-visible:bg-accent",
                  i === index ? "text-foreground" : "text-foreground/90",
                )}
              >
                <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium" title={c.title}>
                  {c.title}
                </span>
                {i === index && <Check size={13} className="shrink-0 text-muted-foreground" aria-hidden />}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Button variant="ghost" size="icon-xs" aria-label="Next chapter" title="Next chapter" disabled={!next} onClick={() => next && onGo(next.id)}>
        <CaretRight />
      </Button>
    </div>
  );
}
