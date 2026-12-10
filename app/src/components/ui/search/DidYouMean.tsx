import { useLayoutEffect, useRef, useState } from "react";
import { KeyCap } from "@/components/ui/KeyCap";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Suggestion } from "@/lib/search/suggest";
import { cn } from "@/lib/utils";

/** Narrower than this (px) the sentence gives way to the corrected words. */
const NARROW_PX = 240;

/**
 * "Did you mean partial fractions?": one button, the whole line, which hands
 * the corrected query to `onUse`. Changed words are bold and the phrase takes
 * the brand colour. A container under 240px (the lecture dock's find) shows
 * the corrected words alone as a pill, the sentence as its tooltip.
 * `useDidYouMean` decides when there is a suggestion; the caller renders this
 * only then. `hint` is the key that also takes it (a field with a results
 * list takes Tab); the lecture dock's button is just a focusable one after
 * the field.
 */
export function DidYouMean({
  suggestion,
  onUse,
  variant = "line",
  hint,
  compact,
  className,
}: {
  suggestion: Suggestion;
  onUse: (query: string) => void;
  /** `line` fills the row under a field; `pill` is a small rounded button. */
  variant?: "line" | "pill";
  hint?: string;
  /** Force the words-only form; by default it follows the container's width. */
  compact?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth < NARROW_PX);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const short = compact ?? narrow;
  const sentence = `Did you mean ${suggestion.query}?`;

  const button = (
    <button
      type="button"
      aria-label={`Search for ${suggestion.query} instead`}
      onClick={() => onUse(suggestion.query)}
      className={cn(
        "flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground transition-[background-color] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/60",
        variant === "line"
          ? "h-8 w-full rounded-md px-2.5 text-[12.5px] hover:bg-brand/10"
          : "h-6 rounded-full bg-brand/10 px-2 text-[11px] hover:bg-brand/15",
      )}
    >
      {short ? (
        <span className="min-w-0 truncate font-semibold text-brand">{suggestion.words.join(" ")}</span>
      ) : (
        <>
          <span className="shrink-0">Did you mean</span>
          <span className="min-w-0 truncate text-brand">
            {suggestion.parts.map((part, i) =>
              part.changed ? <b key={i} className="font-semibold">{part.text}</b> : part.text,
            )}
            <span className="text-muted-foreground">?</span>
          </span>
        </>
      )}
      {hint && <KeyCap className="ml-auto shrink-0">{hint}</KeyCap>}
    </button>
  );

  return (
    <div ref={box} className={cn("min-w-0", className)}>
      {/* The sentence is the tooltip only where it is not shown. */}
      <Tooltip open={short ? undefined : false}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{sentence}</TooltipContent>
      </Tooltip>
    </div>
  );
}
