import { useEffect, useRef, type RefObject } from "react";

import { placeCaretAtEnd } from "@/components/harness/composer/editor/focus";

const FRAME = "[data-composer-frame]";
const BOX = '[role="textbox"]';

/**
 * Gives the composer's text box its focus back after the + menu took it: the
 * box last focused in the trigger's frame (a multi-part answer has several),
 * else its first, with the caret where the box kept it.
 */
export function useBoxFocus(trigger: RefObject<HTMLElement | null>): () => void {
  const last = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const frame = trigger.current?.closest<HTMLElement>(FRAME);
    if (!frame) return;
    const seen = (target: EventTarget | null) => {
      // Duck-typed: a frame-less DOM (a unit test's) has no global `Element`.
      const box = target && "closest" in target ? (target as Element).closest<HTMLElement>(BOX) : null;
      if (box && frame.contains(box)) last.current = box;
    };
    seen(document.activeElement);
    const onFocus = (e: FocusEvent) => seen(e.target);
    frame.addEventListener("focusin", onFocus);
    return () => frame.removeEventListener("focusin", onFocus);
  }, [trigger]);

  return () => {
    const frame = trigger.current?.closest<HTMLElement>(FRAME);
    const kept = last.current;
    const box = kept?.isConnected && frame?.contains(kept) ? kept : frame?.querySelector<HTMLElement>(BOX);
    if (box) placeCaretAtEnd(box, false);
  };
}
