import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { DiagramLightbox, type DiagramSize } from "@/components/markdown/DiagramLightbox";
import { Mermaid } from "@/components/markdown/Mermaid";
import { mermaidId, renderMermaid } from "@/components/markdown/mermaidRender";
import { lessonMapSource, STATUS_MARK, type LessonMapData } from "@/lib/harness/tutorSession";
import { subscribeTheme, themeKey } from "@/lib/ui/themes";

/**
 * A reply's lesson map: a mermaid flowchart with each step's status written in
 * its box, coloured by `styles/diagram.css`. Until it draws, or where mermaid
 * cannot, the steps are a list. `source` is the block, which a copy takes.
 */
export function LessonMap({ map, source, footer }: { map: LessonMapData; source: string; footer?: ReactNode }) {
  const md = `~~~tutor-map\n${source}\n~~~`;
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border bg-card">
      <Mermaid code={lessonMapSource(map)} md={md} className="px-3 py-2">
        <ol data-md={md} className="my-0 list-decimal py-3 pr-3.5 pl-8 text-xs leading-5">
          {map.nodes.map((node) => (
            <li key={node.id}>
              {node.label} <span className="text-muted-foreground">· {STATUS_MARK[node.status]}</span>
            </li>
          ))}
        </ol>
      </Mermaid>
      {footer}
    </div>
  );
}

/** A map opened large, to pan and zoom, from outside its reply. */
export function LessonMapViewer({
  map,
  open,
  onOpenChange,
}: {
  map: LessonMapData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const theme = useSyncExternalStore(subscribeTheme, themeKey);
  const [id] = useState(mermaidId);
  const [drawn, setDrawn] = useState<{ svg: string; size: DiagramSize } | null>(null);
  const code = lessonMapSource(map);
  useEffect(() => {
    if (!open) return;
    let live = true;
    renderMermaid(code, id)
      .then((out) => live && out?.size && setDrawn({ svg: out.svg, size: out.size }))
      .catch((e) => console.error("could not draw the lesson map", e));
    return () => {
      live = false;
    };
    // `theme` only re-runs it: `renderMermaid` reads the theme itself.
  }, [open, code, theme, id]);
  return drawn && <DiagramLightbox svg={drawn.svg} size={drawn.size} open={open} onOpenChange={onOpenChange} />;
}
