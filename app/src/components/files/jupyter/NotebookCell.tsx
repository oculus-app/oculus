import { memo, useMemo } from "react";
import type { Components } from "react-markdown";
import { MarkdownBody } from "@/components/files/FileMarkdown";
import { HighlightedCode } from "@/components/markdown/HighlightedCode";
import { CodeText, MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { useDataDir } from "@/hooks/backend/useDataDir";
import { libraryImageSrc } from "@/lib/files/libraryLinks";
import { attachmentLinks, type Attachment, type Cell } from "@/lib/jupyter/notebook";
import { CellOutput, useBlobUrl } from "./CellOutput";

/** The gutter holding `In [n]`, and the column cells and outputs share. */
const ROW = "grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2";

/**
 * One cell: markdown rendered as a note is (maths included, a pasted
 * picture from its attachments, a relative one beside the notebook); code
 * highlighted on a raised panel with `[n]` in the gutter and its outputs
 * under it; a raw cell as plain text.
 */
export const NotebookCell = memo(function NotebookCell({ cell, language, path }: { cell: Cell; language: string; path: string }) {
  if (cell.kind === "markdown") return <MarkdownCell cell={cell} path={path} />;
  if (cell.kind === "raw") {
    return (
      <div className={ROW}>
        <span />
        <CodeText className="px-3 text-muted-foreground">{cell.source}</CodeText>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className={ROW}>
        <span className="pt-2.5 text-right text-[11px] text-muted-foreground tabular-nums" title={`In [${cell.count ?? " "}]`}>
          [{cell.count ?? " "}]
        </span>
        <CodeText className="rounded-lg bg-surface-raised px-3 py-2.5 text-[12.5px]">
          <HighlightedCode info={language} code={cell.source} />
        </CodeText>
      </div>
      {cell.outputs.map((output, i) => (
        <div key={i} className={ROW}>
          <span />
          <div className="min-w-0 px-3">
            <CellOutput output={output} />
          </div>
        </div>
      ))}
    </div>
  );
});

function MarkdownCell({ cell, path }: { cell: Cell; path: string }) {
  const dataDir = useDataDir();
  const text = useMemo(() => attachmentLinks(cell.source), [cell.source]);
  const components = useMemo<Components>(
    () => ({
      ...MD_COMPONENTS,
      img: ({ src, alt }: { src?: string; alt?: string }) => {
        const raw = typeof src === "string" ? src : "";
        const attached = raw.startsWith("#attachment=") ? cell.attachments[decodeURIComponent(raw.slice(12))] : undefined;
        if (attached) return <AttachedPicture attachment={attached} alt={alt ?? ""} />;
        const resolved = raw && !raw.startsWith("#") && dataDir ? libraryImageSrc(raw, path, dataDir) : "";
        if (!resolved) return <span title={raw}>{alt}</span>;
        return <img className="my-3 max-w-full rounded-lg" src={resolved} alt={alt ?? ""} />;
      },
    }),
    [cell.attachments, dataDir, path],
  );
  return (
    <div className={ROW}>
      <span />
      <div className="markdown-body min-w-0 [&>:first-child]:mt-0 [&>:last-child]:mb-0">
        <MarkdownBody text={text} components={components} />
      </div>
    </div>
  );
}

function AttachedPicture({ attachment, alt }: { attachment: Attachment; alt: string }) {
  const url = useBlobUrl(attachment.mime, attachment.data);
  return url ? <img className="my-3 max-w-full rounded-lg" src={url} alt={alt} /> : null;
}
