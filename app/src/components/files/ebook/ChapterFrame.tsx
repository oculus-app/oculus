import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { appFontFaces, chapterDocument, needsWhitePage, WHITE_PAGE, type FrameLook } from "@/lib/ebook/frame";
import { linkIndex, linkTarget, type LinkTarget } from "@/lib/ebook/links";
import type { ChapterEntry } from "@/lib/ebook/commands";
import { isDark, subscribeTheme, themeKey } from "@/lib/ui/themes/observe";

/** Where to put the pane once a chapter is drawn: a named place in it, or
 *  a fraction of the way down (0, its top). */
export type Landing = { fragment: string } | { fraction: number };

/**
 * One chapter in a frame as tall as the chapter, so the pane is the one
 * scroller. The frame takes `sandbox="allow-same-origin"` and never
 * `allow-scripts`; see the comment on the element. Links are rewritten
 * (`chapterDocument`) and read back on the frame's `load`: another chapter
 * or a web page goes to `onLink`, a place in this one scrolls the pane.
 */
export function ChapterFrame({
  id,
  html,
  title,
  chapters,
  scroller,
  landing,
  onLink,
}: {
  /** The chapter shown: a link to it is a link to a place in it. */
  id: string;
  html: string;
  title: string;
  chapters: readonly ChapterEntry[];
  scroller: RefObject<HTMLDivElement | null>;
  /** Applied once per chapter, after its first draw. */
  landing: Landing;
  onLink: (target: LinkTarget) => void;
}) {
  const theme = useSyncExternalStore(subscribeTheme, themeKey);
  // `theme` stands for the tokens `frameLook` reads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const built = useMemo(() => chapterDocument(html, frameLook()), [html, theme]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const landed = useRef(false);
  const pending = useRef<string | null>(null);
  const observer = useRef<ResizeObserver | null>(null);

  // A new chapter starts at the pane's height and lands once.
  useEffect(() => {
    landed.current = false;
    setHeight(null);
  }, [html]);
  useEffect(() => () => observer.current?.disconnect(), []);

  const measure = (doc: Document) => {
    const body = doc.body;
    const next = Math.ceil(Math.max(doc.documentElement.offsetHeight, body ? body.scrollHeight : 0));
    if (next > 0) setHeight((h) => (h === next ? h : next));
    return next;
  };

  const reveal = (doc: Document, fragment: string) => {
    const el = doc.getElementById(fragment) ?? doc.getElementsByName(fragment)[0];
    const pane = scroller.current;
    if (!el || !pane || !frame.current) return;
    pane.scrollTop = frame.current.offsetTop + offsetTopIn(el as HTMLElement);
  };

  const onLoad = () => {
    const el = frame.current;
    const win = el?.contentWindow;
    if (!el || !win) return;
    let href = "";
    try {
      href = win.location.href;
    } catch {
      href = "";
    }
    if (href !== "about:srcdoc") {
      // A rewritten link (or anything else) navigated the frame: put the
      // chapter back, then act on where the link led.
      const index = linkIndex(href);
      const from = chapters.find((c) => c.id === id)?.path ?? "";
      const target = index == null ? null : linkTarget(built.links[index] ?? "", from, chapters);
      el.srcdoc = built.doc;
      if (target?.kind === "here") pending.current = target.fragment;
      else if (target?.kind === "chapter" && target.id === id) pending.current = target.fragment ?? "";
      else if (target) onLink(target);
      return;
    }
    const doc = el.contentDocument;
    if (!doc?.body) return;
    whitePage(doc, win);
    measure(doc);
    observer.current?.disconnect();
    observer.current = new ResizeObserver(() => measure(doc));
    observer.current.observe(doc.body);
    void doc.fonts?.ready.then(() => measure(doc));
    // The height is set on the next render; land after it.
    requestAnimationFrame(() => {
      measure(doc);
      requestAnimationFrame(() => {
        const fragment = pending.current;
        pending.current = null;
        if (fragment != null) {
          if (fragment) reveal(doc, fragment);
          else if (scroller.current) scroller.current.scrollTop = 0;
          return;
        }
        if (landed.current) return;
        landed.current = true;
        const pane = scroller.current;
        if (!pane) return;
        if ("fragment" in landing) reveal(doc, landing.fragment);
        else pane.scrollTop = landing.fraction * Math.max(0, pane.scrollHeight - pane.clientHeight);
      });
    });
  };

  return (
    <iframe
      ref={frame}
      // The one frame that takes `allow-same-origin`: it never gets
      // `allow-scripts`, so nothing in the book can run, and the pane can
      // read the chapter's height and links. Rust removes scripts too.
      sandbox="allow-same-origin"
      srcDoc={built.doc}
      title={title}
      onLoad={onLoad}
      style={{ height: height ?? "100%" }}
      className="block w-full border-0"
    />
  );
}

/** The app's tokens and fonts as the frame's base style takes them. */
function frameLook(): FrameLook {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const dark = isDark();
  return {
    dark,
    background: token("--color-card", dark ? "#1e1e1e" : "#ffffff"),
    foreground: token("--color-foreground", dark ? "#ececec" : "#1f1f1f"),
    muted: token("--color-muted-foreground", "#8a8a8a"),
    brand: token("--color-brand", "#5e6ad2"),
    border: token("--color-border", "#d9d9d9"),
    fonts: appFontFaces(),
  };
}

/** A book whose colours can't be read on the app's ground is shown on a
 *  white page, as a PDF's is. */
function whitePage(doc: Document, win: Window) {
  const style = (el: Element) => (win.getComputedStyle ? win.getComputedStyle(el) : getComputedStyle(el));
  const body = style(doc.body);
  if (needsWhitePage(body.color, [body.backgroundColor, style(doc.documentElement).backgroundColor])) {
    doc.documentElement.setAttribute(WHITE_PAGE, "white");
  }
}

/** An element's top in its document, in layout pixels (offsets, which page
 *  zoom leaves alone). */
function offsetTopIn(el: HTMLElement): number {
  let top = 0;
  for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
  return top;
}
