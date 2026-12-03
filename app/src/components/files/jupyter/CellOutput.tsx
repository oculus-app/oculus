import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { MarkdownBody } from "@/components/files/FileMarkdown";
import { AnsiText, MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { sanitize } from "@/components/markdown/genui/sanitize";
import { clipLines, pictureBlob, type Output, type PictureMime } from "@/lib/jupyter/notebook";
import { cn } from "@/lib/utils";

/** A rich output (HTML, markdown) taller than this is clipped behind Show more. */
const CLIP_HEIGHT = 480;

/** The last clipped lines fade out over the Show more line. */
const FADE = "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]";

/** One saved output, drawn by its type; nothing in it runs. */
export function CellOutput({ output }: { output: Output }) {
  switch (output.type) {
    case "text":
      return <TextOutput text={output.text} className={output.stderr ? "text-destructive" : undefined} />;
    case "error":
      return <TextOutput text={output.traceback.length ? output.traceback.join("\n") : `${output.ename}: ${output.evalue}`} className="text-destructive" />;
    case "picture":
      return <PictureOutput mime={output.mime} data={output.data} width={output.width} />;
    case "html":
      return <HtmlOutput html={output.html} plain={output.plain} />;
    case "markdown":
      return (
        <HeightClip>
          <div className="markdown-body [&>:first-child]:mt-0 [&>:last-child]:mb-0">
            <MarkdownBody text={output.text} components={MD_COMPONENTS} />
          </div>
        </HeightClip>
      );
  }
}

/** Terminal text with its colours (`parseAnsi`), its first lines only until
 *  Show more when it is long (`clipLines`). */
function TextOutput({ text, className }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const { lines, shown } = useMemo(() => clipLines(text), [text]);
  const hidden = lines.length - shown;
  return (
    <div>
      <AnsiText lines={open || !hidden ? lines : lines.slice(0, shown)} className={cn(className, !open && hidden > 0 && FADE)} />
      {hidden > 0 && (
        <ShowMore open={open} onToggle={() => setOpen(!open)}>
          {open ? "Show fewer lines" : `Show ${hidden} more ${hidden === 1 ? "line" : "lines"}`}
        </ShowMore>
      )}
    </div>
  );
}

function ShowMore({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  const Caret = open ? CaretUp : CaretDown;
  return (
    <button
      type="button"
      onClick={onToggle}
      className="mt-1 inline-flex items-center gap-1 rounded-sm text-[11.5px] text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {children}
      <Caret size={11} aria-hidden />
    </button>
  );
}

/** A blob URL for a picture's bytes while the caller is mounted. */
export function useBlobUrl(mime: PictureMime, data: string): string | null {
  const [url, setUrl] = useState<{ data: string; url: string } | null>(null);
  useEffect(() => {
    let made: string;
    try {
      made = URL.createObjectURL(pictureBlob(mime, data));
    } catch {
      return;
    }
    setUrl({ data, url: made });
    return () => URL.revokeObjectURL(made);
  }, [mime, data]);
  return url?.data === data ? url.url : null;
}

/** A plot or a picture, on white as a notebook draws it (most plots have a
 *  transparent ground and dark axes); an SVG as an `<img>`, so it runs nothing. */
function PictureOutput({ mime, data, width }: { mime: PictureMime; data: string; width?: number }) {
  const url = useBlobUrl(mime, data);
  if (!url) return <div className="h-24" />;
  return <img src={url} alt="" style={width ? { width } : undefined} className="block h-auto max-w-full rounded-md bg-white" draggable={false} />;
}

/**
 * An HTML output (a pandas table, a styled summary) through the `ui` fence's
 * allow-list (`sanitize`): no script, no handler, no picture or link, only
 * its tables, text and inline SVG. One that sanitises to nothing (a plot
 * drawn by script) shows its `text/plain` instead.
 */
function HtmlOutput({ html, plain }: { html: string; plain: string | null }) {
  const prefix = `nb${useId().replace(/[^\w-]/g, "")}`;
  const fragment = useMemo(() => sanitize(html, prefix), [html, prefix]);
  const empty = !fragment.textContent?.trim() && !fragment.querySelector("table, svg");
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.current?.replaceChildren(fragment.cloneNode(true));
  }, [fragment]);
  if (empty) return plain ? <TextOutput text={plain} /> : null;
  return (
    <HeightClip>
      <div ref={host} className="nb-html" />
    </HeightClip>
  );
}

/** Clips its content at `CLIP_HEIGHT` behind Show more, measured as it
 *  lays out; never a scroller of its own. */
function HeightClip({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setTall(el.scrollHeight > CLIP_HEIGHT + 120);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el.firstElementChild ?? el);
    return () => observer.disconnect();
  }, []);
  const clipped = tall && !open;
  return (
    <div>
      <div ref={box} className={cn(clipped && ["overflow-hidden", FADE])} style={clipped ? { maxHeight: CLIP_HEIGHT } : undefined}>
        {children}
      </div>
      {tall && (
        <ShowMore open={open} onToggle={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </ShowMore>
      )}
    </div>
  );
}
