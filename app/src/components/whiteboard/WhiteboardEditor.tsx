import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { ShareNetworkIcon } from "@phosphor-icons/react";
import type { DbFile } from "@/lib/db";
import { fileTitle } from "@/lib/files/openFile";
import { parseWhiteboardDocument, serializeWhiteboardDocument, type WhiteboardDocument } from "@/lib/whiteboard/model";
import { whiteboardSessions } from "@/lib/whiteboard/sessionRuntime";
import { noteNotebookPage, registerOpenNotebook } from "@/lib/whiteboard/openNotebooks";
import { useNotebookSnapshots } from "@/hooks/whiteboard/useNotebookSnapshots";
import { saveWhiteboardCopy } from "@/lib/whiteboard/files";
import { errorMessage } from "@/lib/whiteboard/authority";
import type { WhiteboardSnapshot } from "@/lib/whiteboard/sessions";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useSharing } from "@/lib/sharing/store";
import { devices } from "@/lib/sharing/view";
import { WhiteboardShareDialog } from "./WhiteboardShareDialog";
import type { WhiteboardKind } from "@/lib/whiteboard/paper";
import { kindNoun, kindTitle } from "@/lib/whiteboard/kindWords";
import { WhiteboardSurface } from "./WhiteboardSurface";

const SHARING: Partial<Record<WhiteboardSnapshot["authority"], string>> = { attaching: "Starting sharing", live: "Sharing", paused: "Sharing paused", ended: "Sharing ended" };
const saveLabel = (status: WhiteboardSnapshot["status"]) =>
  status === "saving" ? "Saving…" : status === "unsaved" ? "Unsaved changes" : status === "error" ? "Save failed" : "Saved";
// Scrolling and zooming are not edits: the camera is written only alongside a real change.
const keepCameraLocal = () => {};

/**
 * `kind` is the file's. A `.notebook` gets its pages (`WhiteboardSurface`), page pictures for chat agents and the open-notebook
 * chat context; a `.whiteboard` is an infinite board, and any `paper` in it is saved back untouched and otherwise ignored.
 * Renaming rides on the host page's breadcrumb title (`renameRef`), and save status + Share sit in the surface's top bar.
 */
export default function WhiteboardEditor({ file, kind = "whiteboard", renameRef }: {
  file: DbFile;
  kind?: WhiteboardKind;
  renameRef?: MutableRefObject<((title: string) => void) | null>;
}) {
  const session = useMemo(() => whiteboardSessions.open(file), [file.id]);
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot);
  const lastDocument = useRef<{ text: string; document: WhiteboardDocument } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const renamingRef = useRef(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  // Mounted on first use, then kept so closing animates; sharing outlives the dialog.
  const [shareMounted, setShareMounted] = useState(false);
  const { share } = useSharing(file.id);
  useEffect(() => {
    void session.load().catch(() => {});
    const flush = () => { void session.flush().catch(() => {}); };
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); void session.flush().finally(() => session.release()).catch(() => {}); };
  }, [session]);

  const parsed = useMemo(() => {
    if (snapshot.text == null) return {};
    try {
      if (lastDocument.current?.text === snapshot.text) return { document: lastDocument.current.document };
      const document = parseWhiteboardDocument(snapshot.text);
      lastDocument.current = { text: snapshot.text, document };
      return { document };
    }
    catch (error) { return { error: String(error) }; }
  }, [snapshot.text]);

  const rename = useCallback(async (nextTitle: string) => {
    if (renamingRef.current || nextTitle === fileTitle(session.file)) return;
    renamingRef.current = true;
    setRenaming(true);
    setRenameError(null);
    try { await session.rename(nextTitle); }
    catch (error) { setRenameError(errorMessage(error)); }
    finally { renamingRef.current = false; setRenaming(false); }
  }, [session]);

  useEffect(() => {
    if (!renameRef) return;
    renameRef.current = (next) => { void rename(next); };
    return () => { renameRef.current = null; };
  }, [renameRef, rename]);

  const act = (action: () => Promise<unknown>) => { setNotice(null); void action().catch((error) => setNotice({ text: errorMessage(error), failed: true })); };
  const keepDraftCopy = () => act(async () => {
    const copy = await saveWhiteboardCopy(session.file, `${fileTitle(session.file)} (draft)`, snapshot.text!);
    setNotice({ text: `Draft saved as ${fileTitle(copy)} in Drive.`, failed: false });
  });
  const clients = snapshot.authority === "live" && share?.clients ? ` · ${devices(share.clients)}` : "";
  const sharing = SHARING[snapshot.authority] && `${SHARING[snapshot.authority]}${clients}`;
  const blocked = !!snapshot.recovery || !!snapshot.conflict;
  const notebook = kind === "notebook";
  const noun = kindNoun(kind);
  const snapshotError = useNotebookSnapshots(session.file, notebook ? parsed.document : undefined);
  const pageCount = notebook ? parsed.document?.paper?.pages.length : undefined;
  const pageInView = useRef(0);
  const openTitle = fileTitle(session.file), openPath = session.file.relative_path;
  // While a notebook is open, a chat message tells the agent which one and where to read it.
  useEffect(() => {
    if (!pageCount) return;
    return registerOpenNotebook(file.id, { path: openPath, title: openTitle, pages: pageCount, page: pageInView.current + 1 });
  }, [file.id, openPath, openTitle, pageCount]);

  if (snapshot.text == null && snapshot.status !== "error") return <LoadingFill />;
  if (!parsed.document) return (
    <div className="p-6 text-xs text-destructive" role="alert">
      <p>{parsed.error ?? snapshot.error ?? `${kindTitle(kind)} could not be loaded.`}</p>
      {snapshot.text == null && <Button className="mt-3" size="sm" variant="outline" onClick={() => void session.load().catch(() => {})}>Retry</Button>}
    </div>
  );
  if (snapshot.status === "deleted") return <div className="p-6 text-xs text-muted-foreground">This {noun} was deleted.</div>;

  const calmSaved = !sharing && !renaming && snapshot.status === "saved";
  const barEnd = (
    <div className="flex shrink-0 items-center gap-1.5">
      <span
        role="status"
        className={cn(
          "shrink-0 px-1 text-[11px]",
          snapshot.status === "error" ? "text-destructive" : "text-muted-foreground",
          calmSaved && "whiteboard-bar-saved",
        )}
      >
        {sharing && `${sharing} · `}{renaming ? "Renaming…" : saveLabel(snapshot.status)}
      </span>
      {snapshot.status === "error" && !blocked && snapshot.authority !== "paused" && (
        <Button size="xs" variant="outline" onClick={() => void session.flush().catch(() => {})}>Retry save</Button>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Share"
            onClick={() => { setShareMounted(true); setShareOpen(true); }}
            className="h-8 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <ShareNetworkIcon size={15} />
            <span className="whiteboard-bar-share-label">Share</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={8}>Share</TooltipContent>
      </Tooltip>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {shareMounted && <WhiteboardShareDialog session={session} kind={kind} open={shareOpen} onOpenChange={setShareOpen} />}
      {(snapshot.error || renameError) && <p role="alert" className="shrink-0 border-b border-border-subtle px-4 py-2 text-xs text-destructive">{renameError ?? snapshot.error}</p>}
      {snapshotError && <p role="alert" className="shrink-0 border-b border-border-subtle px-4 py-2 text-xs text-destructive">The page pictures a chat agent reads could not be updated: {snapshotError}</p>}
      {notice && <p role={notice.failed ? "alert" : "status"} className={`shrink-0 border-b border-border-subtle px-4 py-2 text-xs ${notice.failed ? "text-destructive" : "text-muted-foreground"}`}>{notice.text}</p>}
      {snapshot.recovery && <div className="flex shrink-0 gap-2 px-4 py-2">
        <Button size="sm" variant="outline" disabled={!snapshot.recovery.valid} onClick={() => session.recoverDraft()}>Use recovery copy</Button>
        <Button size="sm" variant="outline" onClick={() => session.discardDraft()}>Keep disk version</Button>
      </div>}
      {snapshot.conflict && <div className="flex shrink-0 gap-2 px-4 py-2">
        <Button size="sm" variant="outline" onClick={() => act(() => session.useSharedWhiteboard())}>Use shared {noun}</Button>
        <Button size="sm" variant="outline" onClick={keepDraftCopy}>Save draft as copy</Button>
      </div>}
      {snapshot.authority === "paused" && <div className="flex shrink-0 gap-2 px-4 py-2">
        <Button size="sm" variant="outline" onClick={() => act(() => session.resolveExternal("adopt-disk"))}>Use file on disk</Button>
        <Button size="sm" variant="outline" onClick={() => act(() => session.resolveExternal("keep-ours"))}>Keep my version</Button>
      </div>}
      <div className="relative min-h-0 flex-1">
        {snapshot.recoveryError && <p role="status" className="absolute right-3 bottom-16 left-3 z-30 rounded-xl border border-border-subtle bg-card px-3 py-2 text-xs text-muted-foreground">{snapshot.recoveryError}</p>}
        <div inert={blocked} className="h-full"><WhiteboardSurface document={parsed.document} title={openTitle} kind={kind} barEnd={barEnd} onPageChange={(index) => { pageInView.current = index; noteNotebookPage(file.id, index + 1); }} onViewportChange={keepCameraLocal} cameraKey={`file:${file.id}`} onChange={(document) => { const text = serializeWhiteboardDocument(document); lastDocument.current = { text, document }; session.update(text); }} /></div>
      </div>
    </div>
  );
}
