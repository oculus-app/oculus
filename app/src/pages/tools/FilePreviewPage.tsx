import { useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { FolderOpen } from "@phosphor-icons/react";
import {
  FacesToolbar,
  FilePreview,
  hasFaces,
  PreviewChromeProvider,
  usePreviewChromeHost,
  usePreviewFace,
} from "@/components/files/preview/FilePreview";
import { PaneHeaderRow, PaneTrail } from "@/components/tabs/PaneHeader";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { archiveEntryOf } from "@/lib/archive/entries";
import { routeLocate } from "@/lib/files/openFile";
import { REVEAL_LABEL, revealPreview, type PreviewSource } from "@/lib/files/preview";

/**
 * `/preview?path=`: a data-dir file with no row, read-only in the viewer its
 * kind names (`FilePreview`) — what a chat agent wrote under
 * `.oculus/agents/`, or a library file before Drive gives it a row. The
 * header row is the trail (its folder, then its name, then what the viewer
 * says of it: a picture's pixel size); a page or an SVG gets a toolbar row
 * with the viewer's controls (an SVG's zoom), Preview/Source and Show in
 * Finder, a PDF or another picture Show in Finder at the end of its own row,
 * any other file Show in Finder in the corner (No preview has its own). An
 * archive's entry, written to the view cache, is titled by its own name and
 * "in" its archive rather than by the cache's folders. A cited spot
 * (`openPath`'s `locate`) rides in router state, as on a file's page.
 */
export default function FilePreviewPage() {
  const [params] = useSearchParams();
  const path = params.get("path") ?? "";
  const { state: routeState } = useLocation();
  const locate = useMemo(() => routeLocate(routeState), [routeState]);
  const [face, setFace] = usePreviewFace(path);
  const { meta, toolsRef, chrome } = usePreviewChromeHost(path);
  const [problem, setProblem] = useState<string | null>(null);
  const cut = path.lastIndexOf("/");
  const name = path.slice(cut + 1);
  const entry = archiveEntryOf(path);
  const folder = entry ? "" : cut > 0 ? path.slice(0, cut) : "";
  const from = entry && `in ${entry.archive ? entry.archive.slice(entry.archive.lastIndexOf("/") + 1) : "an archive"}`;
  const trailMeta = [from, meta].filter(Boolean).join(" · ") || null;
  const source: PreviewSource = { kind: "library", path };
  const faces = hasFaces(name, source);

  if (!path) {
    return <div className="px-6 py-5 text-[13px] text-muted-foreground">No file to show.</div>;
  }

  const reveal = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={REVEAL_LABEL}
          className="shrink-0"
          onClick={() => {
            setProblem(null);
            revealPreview(source).catch((e) => setProblem(String(e)));
          }}
        >
          <FolderOpen size={14} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{REVEAL_LABEL}</TooltipContent>
    </Tooltip>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PaneHeaderRow className="flex h-11 shrink-0 items-center gap-2.5 border-b border-border-subtle px-5">
        <PaneTrail parents={folder ? [{ label: folder }] : []} title={name} meta={trailMeta} shrinkParents />
      </PaneHeaderRow>
      {faces && <FacesToolbar value={face} onChange={setFace} end={reveal} tools={toolsRef} />}
      {problem && (
        <p role="alert" className="border-b border-border-subtle px-5 py-2 text-[13px] text-destructive">
          {problem}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <PreviewChromeProvider value={chrome}>
          <FilePreview key={path} source={source} name={name} face={face} locate={locate} actions={faces ? undefined : reveal} />
        </PreviewChromeProvider>
      </div>
    </div>
  );
}
