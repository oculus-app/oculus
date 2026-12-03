import { EmbedImage } from "@/components/markdown/embed/EmbedImage";
import { EmbedPage } from "@/components/markdown/embed/EmbedPage";
import { fileKindOf } from "@/lib/files/kinds";

/**
 * A picture or HTML page from the library, drawn inline in a reply — what an
 * agent made in `.oculus/agents/` (a chart, a visual summary) shown where it names it.
 *
 * Every element is a `span` or phrasing content: `![alt](path)` alone on a
 * line parses as `<p><img></p>`, and a `<div>` inside a `<p>` is invalid.
 * The wrapper carries `data-md`, so a copied selection gets the markdown
 * back (`lib/markdown/selection.ts`), not the asset URL or the header's text.
 */

/** What `OutputEmbed` draws for a path, by its kind (`lib/files/kinds/`):
 *  a picture or a web page; `null` for anything else. */
export function embedKind(path: string): "image" | "html" | null {
  const { viewer } = fileKindOf(path.split(/[?#]/)[0]);
  if (viewer === "picture") return "image";
  if (viewer === "page") return "html";
  return null;
}

/** `path` is data-dir-relative (`.oculus/agents/…`, `courses/…`). */
export function OutputEmbed({ path, alt, suffix }: { path: string; alt?: string; suffix?: string }) {
  const kind = embedKind(path);
  if (kind === "image") return <EmbedImage path={path} alt={alt} suffix={suffix} />;
  if (kind === "html") return <EmbedPage path={path} alt={alt} />;
  return null;
}
