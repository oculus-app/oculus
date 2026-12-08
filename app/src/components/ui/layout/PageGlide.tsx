import { useCallback, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useLayoutSize } from "@/hooks/ui/useLayoutSize";

/** Pins the page to the popover corner nearest its trigger, read from the
 *  `data-side` / `data-align` Radix puts on the popover, so a size change
 *  grows away from the trigger. */
const PIN = [
  "absolute top-0 left-0",
  "[[data-side=top]_&]:top-auto [[data-side=top]_&]:bottom-0",
  "[[data-side=left]_&]:left-auto [[data-side=left]_&]:right-0",
  "[[data-side=top][data-align=end]_&]:left-auto [[data-side=top][data-align=end]_&]:right-0",
  "[[data-side=bottom][data-align=end]_&]:left-auto [[data-side=bottom][data-align=end]_&]:right-0",
  "[[data-side=left][data-align=end]_&]:top-auto [[data-side=left][data-align=end]_&]:bottom-0",
  "[[data-side=right][data-align=end]_&]:top-auto [[data-side=right][data-align=end]_&]:bottom-0",
].join(" ");

/**
 * A popover body that shows one page at a time, in place. The frame is
 * sized to the page showing and eases to the next page's size, so the
 * popover grows or shrinks around it instead of jumping; a page that
 * replaces another slides in from `from`. Until the first page is measured
 * it sits in flow and gives the frame its size. The popover holding it
 * should be `w-auto overflow-hidden p-0`, with the width on the pages.
 */
export function PageGlide({
  page,
  slide,
  from,
  pageRef,
  onKeyDown,
  children,
}: {
  /** Which page shows; a new key is a new page. */
  page: string;
  /** Pages have changed since the popover opened, so this one slides in;
   *  the first page shows with the popover's own entrance. */
  slide: boolean;
  /** The side the page slides in from: right going in, left coming back. */
  from: "right" | "left";
  /** The page element, for whoever moves focus into it. */
  pageRef?: (el: HTMLDivElement | null) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const [pageEl, setPageEl] = useState<HTMLDivElement | null>(null);
  const size = useLayoutSize(pageEl);
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      setPageEl(el);
      pageRef?.(el);
    },
    [pageRef],
  );
  return (
    <div
      className="relative overflow-hidden transition-[width,height] duration-200 ease-out motion-reduce:transition-none"
      style={size ? { width: size.width, height: size.height } : undefined}
    >
      <div
        key={page}
        ref={ref}
        onKeyDown={onKeyDown}
        className={cn(
          size && PIN,
          slide &&
            "will-change-[opacity,transform] animate-in fade-in-0 duration-200 motion-reduce:animate-none",
          slide && (from === "right" ? "slide-in-from-right-3" : "slide-in-from-left-3"),
        )}
      >
        {children}
      </div>
    </div>
  );
}
