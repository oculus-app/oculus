import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FolderOpen } from "@phosphor-icons/react";
import { FaceToggle, FilePreview, hasFaces, type PreviewFace } from "@/components/files/preview/FilePreview";
import { PaneCornerAction, PaneHeaderRow, PaneToolbar, PaneTrail } from "@/components/tabs/PaneHeader";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { previewKind, REVEAL_LABEL, revealPreview, type PreviewSource } from "@/lib/files/preview";

/**
 * `/preview?path=`: a data-dir file with no page of its own, read-only in the
 * app (`FilePreview`) — what a chat agent wrote under `.oculus/agents/`, or a
 * file the library has no viewer for. The header row is the trail (its folder,
 * then its name); a picture or page gets a toolbar row with Preview/Source and
 * Show in Finder, a text file Show in Finder alone in the corner (No preview
 * has its own).
 */
export default function FilePreviewPage() {
  const [params] = useSearchParams();
  const path = params.get("path") ?? "";
  const [face, setFace] = useState<PreviewFace>("view");
  const [problem, setProblem] = useState<string | null>(null);
  const cut = path.lastIndexOf("/");
  const name = path.slice(cut + 1);
  const folder = cut > 0 ? path.slice(0, cut) : "";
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
        <PaneTrail parents={folder ? [{ label: folder }] : []} title={name} shrinkParents />
      </PaneHeaderRow>
      {faces && (
        <PaneToolbar
          end={
            <>
              <FaceToggle value={face} onChange={setFace} />
              {reveal}
            </>
          }
        />
      )}
      {problem && (
        <p role="alert" className="border-b border-border-subtle px-5 py-2 text-[13px] text-destructive">
          {problem}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <FilePreview key={path} source={source} name={name} face={face} />
        {!faces && previewKind(name) !== "none" && <PaneCornerAction>{reveal}</PaneCornerAction>}
      </div>
    </div>
  );
}
