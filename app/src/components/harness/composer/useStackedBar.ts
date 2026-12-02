import { useLayoutEffect, useState } from "react";

/** Slack before the text returns beside the controls, so a width on the
 *  edge does not flip the bar back and forth. */
const SLACK = 12;

/**
 * Whether the compact bar's text has a row to itself, over its controls.
 * One line shares the controls' row. Once the text needs a second line it
 * takes the bar's full width and the controls drop beneath it, and it comes
 * back only when it would fit on one line beside them again. Sizes are
 * layout pixels or ratios of rects, which page zoom leaves alone. `draft`
 * re-reads on an edit that changes no height.
 */
export function useStackedBar(
  text: HTMLElement | null,
  controls: HTMLElement | null,
  draft: string,
  leading: HTMLElement | null = null,
): boolean {
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    if (!text || !controls) return;
    const read = () => {
      const box = text.querySelector<HTMLElement>('[role="textbox"]');
      if (!box) return;
      const line = parseFloat(getComputedStyle(box).lineHeight) || 16;
      const lines = Math.round(box.scrollHeight / line);
      setStacked((was) => {
        if (lines > 1) return true;
        if (!was || !draft) return false;
        // Measure the `.cm-line` contents, not `.cm-content`, whose block child spans the full box.
        const range = document.createRange();
        range.selectNodeContents(box.querySelector(".cm-line") ?? box);
        const drawn = box.getBoundingClientRect().width;
        const words = drawn ? (range.getBoundingClientRect().width / drawn) * box.offsetWidth : 0;
        return words + SLACK > box.offsetWidth - controls.offsetWidth - (leading?.offsetWidth ?? 0);
      });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(text);
    return () => observer.disconnect();
  }, [text, controls, draft, leading]);
  return stacked;
}
