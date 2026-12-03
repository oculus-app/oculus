import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "@phosphor-icons/react";
import { PaneToolbar } from "@/components/tabs/PaneHeader";
import { usePreviewChrome } from "@/components/files/preview/chrome";
import { NoViewer } from "@/components/files/preview/NoViewer";
import { ViewerNotice } from "@/components/files/preview/ViewerNotice";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { DRM_REASON, epubChapter, epubOpen, type Book, type Chapter } from "@/lib/ebook/commands";
import type { LinkTarget } from "@/lib/ebook/links";
import { loadPlace, savePlace } from "@/lib/ebook/place";
import { fileViewProblem } from "@/lib/files/fileView";
import { openLink } from "@/lib/shell/tabRouters";
import { ChapterFrame, type Landing } from "./ChapterFrame";
import { ChapterNav, chapterLabel } from "./ChapterNav";

/** A place is saved this long after the pane stops scrolling. */
const SAVE_MS = 400;

/**
 * An EPUB a chapter at a time (`epub_open`, `epub_chapter`): the chapter in
 * a frame that runs nothing (`ChapterFrame`), the chapter menu and Previous
 * / Next in the toolbar row and again at the chapter's end, the title and
 * author in the header's meta. The place is remembered per file and the
 * book reopens there. A book with DRM gets the no-viewer page, saying so.
 * See docs/viewers.md, "Archives and e-books are read in Rust".
 */
export function EbookFileViewer({ path, name, actions }: { path: string; name: string; actions?: ReactNode }) {
  const read = useBook(path);
  const setMeta = usePreviewChrome()?.setMeta;
  const book = read && "book" in read ? read.book : null;
  useEffect(() => {
    if (!book) return;
    const stem = name.replace(/\.[^.]+$/, "");
    setMeta?.([book.title !== stem ? book.title : "", book.author ?? ""].filter(Boolean).join(" · ") || null);
  }, [setMeta, book, name]);

  if (!read) return <LoadingFill />;
  if ("error" in read) return <ViewerNotice title="Oculus can't open this book" reason={read.error} />;
  if (read.book.drm) return <NoViewer name={name} source={{ kind: "library", path }} reason={DRM_REASON} />;
  if (!read.book.chapters.length) {
    return <ViewerNotice title="This book has no chapters Oculus can show" reason={read.book.notes.join(" ") || "Its reading order is empty."} />;
  }
  return <Reader key={path} path={path} book={read.book} actions={actions} />;
}

function Reader({ path, book, actions }: { path: string; book: Book; actions?: ReactNode }) {
  const { chapters } = book;
  const [at, setAt] = useState<{ id: string; landing: Landing }>(() => {
    const place = loadPlace(path);
    return place && chapters.some((c) => c.id === place.chapter)
      ? { id: place.chapter, landing: { fraction: place.fraction } }
      : { id: chapters[0].id, landing: { fraction: 0 } };
  });
  const index = Math.max(0, chapters.findIndex((c) => c.id === at.id));
  const chapter = useChapter(path, at.id);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef(at.id);
  shown.current = at.id;

  const go = (id: string, fragment: string | null = null) => {
    setAt({ id, landing: fragment ? { fragment } : { fraction: 0 } });
    savePlace(path, { chapter: id, fraction: 0 });
  };
  const onLink = (target: LinkTarget) => {
    if (target.kind === "chapter") go(target.id, target.fragment);
    else if (target.kind === "web") void openLink(target.url);
  };

  // The place, saved once scrolling settles.
  useEffect(() => {
    const pane = scroller.current;
    if (!pane) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const id = at.id;
    const save = () => {
      timer = null;
      // A chapter left behind keeps the place `go` saved for the next.
      if (shown.current !== id) return;
      const room = pane.scrollHeight - pane.clientHeight;
      savePlace(path, { chapter: id, fraction: room > 0 ? pane.scrollTop / room : 0 });
    };
    const onScroll = () => {
      if (timer != null) clearTimeout(timer);
      timer = setTimeout(save, SAVE_MS);
    };
    pane.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      pane.removeEventListener("scroll", onScroll);
      if (timer != null) {
        clearTimeout(timer);
        save();
      }
    };
  }, [path, at.id, chapter]);

  const note = [...book.notes, chapter && "chapter" in chapter ? chapter.chapter.notice : null].filter(Boolean).join(" ");
  const prev = chapters[index - 1];
  const next = chapters[index + 1];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneToolbar end={actions}>
        <ChapterNav chapters={chapters} index={index} onGo={(id) => go(id)} />
      </PaneToolbar>
      {note && (
        <p className="truncate border-b border-border-subtle px-5 py-2 text-[12px] text-muted-foreground" title={note}>
          {note}
        </p>
      )}
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto">
        {!chapter ? (
          <LoadingFill />
        ) : "error" in chapter ? (
          <ViewerNotice title={`Oculus can't show ${chapters[index].title}`} reason={chapter.error} />
        ) : (
          <>
            <ChapterFrame
              id={at.id}
              html={chapter.chapter.html}
              title={chapter.chapter.title}
              chapters={chapters}
              scroller={scroller}
              landing={at.landing}
              onLink={onLink}
            />
            <nav aria-label="Chapters" className="mx-auto flex w-full max-w-[44rem] items-center gap-4 px-8 pt-6 pb-10 text-[12.5px] text-muted-foreground">
              {prev && (
                <button type="button" onClick={() => go(prev.id)} className="flex min-w-0 items-center gap-1.5 hover:text-foreground">
                  <ArrowLeft size={13} className="shrink-0" aria-hidden />
                  <span className="truncate tabular-nums">{chapterLabel(chapters, index - 1)}</span>
                </button>
              )}
              {next && (
                <button type="button" onClick={() => go(next.id)} className="ml-auto flex min-w-0 items-center gap-1.5 hover:text-foreground">
                  <span className="truncate tabular-nums">{chapterLabel(chapters, index + 1)}</span>
                  <ArrowRight size={13} className="shrink-0" aria-hidden />
                </button>
              )}
            </nav>
          </>
        )}
      </div>
    </div>
  );
}

function useBook(path: string): { book: Book } | { error: string } | null {
  const [state, setState] = useState<{ path: string; read: { book: Book } | { error: string } } | null>(null);
  useEffect(() => {
    let live = true;
    epubOpen(path).then(
      (book) => live && setState({ path, read: { book } }),
      (e) => live && setState({ path, read: { error: fileViewProblem(String(e)) } }),
    );
    return () => {
      live = false;
    };
  }, [path]);
  return state?.path === path ? state.read : null;
}

function useChapter(path: string, id: string): { chapter: Chapter } | { error: string } | null {
  const key = `${path}\n${id}`;
  const [state, setState] = useState<{ key: string; read: { chapter: Chapter } | { error: string } } | null>(null);
  useEffect(() => {
    let live = true;
    epubChapter(path, id).then(
      (chapter) => live && setState({ key, read: { chapter } }),
      (e) => live && setState({ key, read: { error: fileViewProblem(String(e)) } }),
    );
    return () => {
      live = false;
    };
  }, [path, id, key]);
  return useMemo(() => (state?.key === key ? state.read : null), [state, key]);
}
