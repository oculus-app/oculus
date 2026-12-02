import { useEffect, useState, type RefObject } from "react";
import { initialPageHeight, nextPageHeight, readPageHeight } from "./pagePrepare";

/**
 * The height a sandboxed page reports for itself (`REPORT_HEIGHT`, injected
 * by `prepare`), for its frame to take so the page never scrolls inside it.
 * Only `frame`'s own reports count: an expanded copy and other pages post
 * the same message. A new `doc` (a theme flip rebuilds it) keeps the last
 * height until the page reports again; `nextPageHeight` clamps it and stops
 * a page that grows with its viewport.
 */
export function usePageHeight(frame: RefObject<HTMLIFrameElement | null>, doc: unknown): number {
  const [sizing, setSizing] = useState(initialPageHeight);
  useEffect(() => {
    setSizing((current) => initialPageHeight(current.height));
    const onMessage = (e: MessageEvent) => {
      const report = readPageHeight(e, frame.current?.contentWindow ?? null);
      if (report !== null) setSizing((current) => nextPageHeight(current, report));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [doc, frame]);
  return sizing.height;
}
