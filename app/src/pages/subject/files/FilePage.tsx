import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { isWebUrl } from "@/lib/browser";
import { edThreadId } from "@/lib/ed/links";
import { OpenOriginal } from "@/components/files/OpenOriginal";
import { DrawOnCopy } from "@/components/whiteboard/DrawOnCopy";
import { drawingKindOf } from "@/lib/whiteboard/drawingKinds";
import { kindTitle } from "@/lib/whiteboard/kindWords";
import { markEdViewed } from "@/lib/ed/views";
import {
  DocumentControls,
  type DocumentActions,
  type EditorMode,
  type SaveStatus,
} from "@/components/documents/DocumentControls";
import { FileViewer, PdfMdToggle, usePdfMd } from "@/components/files/FileViewer";
import {
  FacesToolbar,
  hasFaces,
  PreviewChromeProvider,
  usePreviewChromeHost,
  usePreviewFace,
} from "@/components/files/preview/FilePreview";
import { fileKindOf } from "@/lib/files/kinds";
import { MarkdownUnavailable } from "@/components/files/ParseState";
import { DriveFileTrail } from "@/components/drive/header/DriveFileCrumbs";
import { SubjectTrail, fileCrumbFolder } from "@/components/subjects/SubjectCrumbs";
import { DRIVE_HREF } from "@/lib/drive/routes";
import { TOP_LEVEL } from "@/lib/files/libraryLayout";
import { LessonView } from "@/components/lessons/LessonView";
import { useLessonIndex } from "@/hooks/data/useLessonIndex";
import { useSubjectFiles } from "@/hooks/data/useSubjectFiles";
import {
  filePagePath,
  fileTitle,
  openFileSmart,
  recordFileAccess,
  routeLocate,
  routeParseDetails,
} from "@/lib/files/openFile";
import { useLocateHighlight } from "@/hooks/find/useLocateHighlight";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { PaneCornerAction, PaneHeaderRow } from "@/components/tabs/PaneHeader";
import type { DbFile } from "@/lib/db";

const WhiteboardEditor = lazy(() => import("@/components/whiteboard/WhiteboardEditor"));

/** A file the student writes in the app, whose editor follows it across a rename. */
const authored = (file: DbFile) => file.category === "document" || drawingKindOf(file) !== null;

const DocumentEditor = lazy(() =>
  import("@/components/documents/DocumentEditor").then((m) => ({ default: m.DocumentEditor })),
);

/**
 * A file with a row as a full page, in a tab or in the side panel
 * (`openPath`), whatever its kind: `FileViewer` draws it. Standalone, not
 * under SubjectLayout; its breadcrumb stands in for the subject chrome, or
 * for a top-level file (`/drive/.file`) for Drive's. For a student document
 * this page is the editor (`DocumentEditor`); a web page or an SVG gets
 * Preview and Source in a toolbar row, as on `/preview`.
 */
export default function SubjectFilePage() {
  const { subjectId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const relPath = searchParams.get("path");
  // The Drive route has no subject: a top-level file's row hangs off `TOP_LEVEL`.
  const topLevel = subjectId == null;
  const id = topLevel ? TOP_LEVEL.id : Number(subjectId);
  // A cited spot (`openCitation`), from router state: a page in the PDF, or a
  // passage of markdown to highlight.
  const { state: routeState } = useLocation();
  const locate = useMemo(() => routeLocate(routeState), [routeState]);
  const parseDetails = routeParseDetails(routeState);

  const { files, loading, loaded } = useSubjectFiles(Number.isFinite(id) ? id : null);
  const found = useMemo(
    () => files.find((f) => f.relative_path === relPath) ?? null,
    [files, relPath],
  );

  // An authored file renamed under this page keeps its row but loses its path:
  // follow the row by id and update the route, so the editor stays mounted.
  // Notes, whiteboards and notebooks retain their editors; other stale paths leave the file.
  const heldId = useRef<number | null>(null);
  if (found) heldId.current = authored(found) ? found.id : null;
  const moved = useMemo(
    () =>
      found || heldId.current == null
        ? null
        : files.find((f) => f.id === heldId.current && authored(f)) ?? null,
    [found, files],
  );
  const file = found ?? moved;
  useEffect(() => {
    if (moved) navigate(filePagePath(moved.subject_id, moved.relative_path), { replace: true });
  }, [moved, navigate]);

  const pdf = usePdfMd(file);
  // A web page or an SVG shows as itself or as its source.
  const [face, setFace] = usePreviewFace(relPath ?? "");
  // A picture's pixel size beside the name, its zoom in the faces row.
  const { meta, toolsRef, chrome } = usePreviewChromeHost(relPath ?? "");
  // A drawing's kind is its file's (folder and extension), never whether it has pages.
  const drawingKind = file ? drawingKindOf(file) : null;
  const isDocument = file?.category === "document";
  // An Ed lesson whose index lists its slides opens as the lesson view.
  const lesson = useLessonIndex(file);
  const isLessonView = !!lesson.index && lesson.index.slides.length > 0;

  // A cited page is in the PDF: the Markdown face gives way to it.
  const { setViewMode } = pdf;
  useEffect(() => {
    if (locate?.page) setViewMode("pdf");
  }, [locate?.seq, locate?.page, setViewMode]);
  // Not in a document: its editor draws only the lines in view, so the
  // passage may not be in the DOM to find.
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  useLocateHighlight(body, isDocument ? undefined : locate);

  const [mode, setMode] = useState<EditorMode>("live");
  const [status, setStatus] = useState<SaveStatus>({ state: "idle" });
  const [history, setHistory] = useState(false);
  /** The mounted editor's, for the toolbar's Save version. */
  const documentActions = useRef<DocumentActions | null>(null);
  /** The mounted whiteboard/notebook's rename handler, wired to the breadcrumb title. */
  const drawingRename = useRef<((title: string) => void) | null>(null);
  const saveVersion = (label?: string) =>
    documentActions.current
      ? documentActions.current.saveVersion(label)
      : Promise.reject(new Error("The note is still loading."));

  // Direct navigation (restored tab, deep link) bypasses openFileSmart, so
  // record the access here. Keyed on id: the refresh the record triggers
  // replaces `file` with an equal object and must not re-stamp.
  const fileId = file?.id;
  const fileSubjectId = file?.subject_id;
  useEffect(() => {
    if (fileId != null) recordFileAccess({ id: fileId, subject_id: fileSubjectId });
  }, [fileId, fileSubjectId]);
  // Opening an Ed thread here counts as reading it in Ed.
  const threadId = edThreadId(file?.source_url);
  useEffect(() => {
    if (threadId != null) markEdViewed("thread", threadId);
  }, [threadId]);

  const gone = topLevel ? DRIVE_HREF : `/subjects/${id}`;
  if (!Number.isFinite(id) || !relPath) return <Navigate to={topLevel ? DRIVE_HREF : "/subjects"} replace />;

  if (!file) {
    if (loading || !loaded) {
      return (
        <LoadingFill />
      );
    }
    // Files loaded but the path is gone — stale tab after a re-sync.
    return <Navigate to={gone} replace />;
  }

  // A synced page is our markdown of a Canvas page or an Ed thread; this
  // opens the original, embeds and styling included, in a browser tab. The
  // lesson view has its own, for the shown slide.
  const original = !isDocument && !isLessonView && isWebUrl(file.source_url)
    ? <OpenOriginal href={file.source_url!} />
    : null;
  // The end of a PDF's toolbar row. A PDF without markdown says why rather
  // than lacking the toggle; it can be copied into a notebook or a
  // whiteboard to draw on.
  const faces = !isDocument && !drawingKind && !isLessonView && hasFaces(file.filename, { kind: "library", path: file.relative_path });
  // A picture with one face draws its own row, which takes Open original.
  const pictureRow = !faces && !isDocument && !drawingKind && !isLessonView && fileKindOf(file.filename).viewer === "picture";
  const pdfEnd = pdf.isPdf ? (
    <>
      {pdf.mdChecked &&
        (pdf.mdExists ? (
          <PdfMdToggle value={pdf.viewMode} onChange={pdf.setViewMode} />
        ) : (
          <MarkdownUnavailable file={file} openSeq={parseDetails} />
        ))}
      {fileKindOf(file.filename).id === "pdf" && <DrawOnCopy file={file} />}
      {original}
    </>
  ) : null;

  const onRenameDrawing = drawingKind ? (next: string) => drawingRename.current?.(next) : undefined;
  const renameDrawingLabel = drawingKind ? `${kindTitle(drawingKind)} title` : undefined;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <PaneHeaderRow className="h-11 shrink-0 flex items-center gap-2.5 px-5 border-b border-border-subtle">
        {topLevel
          ? <DriveFileTrail folder={fileCrumbFolder(file)} title={fileTitle(file)} meta={meta} onRename={onRenameDrawing} renameLabel={renameDrawingLabel} />
          : <SubjectTrail subjectId={id} folder={fileCrumbFolder(file)} title={fileTitle(file)} meta={meta} onRename={onRenameDrawing} renameLabel={renameDrawingLabel} />}
      </PaneHeaderRow>
      {isDocument && (
        <DocumentControls
          mode={mode}
          onMode={setMode}
          status={status}
          history={history}
          onHistory={setHistory}
          onSaveVersion={saveVersion}
        />
      )}
      {faces && <FacesToolbar value={face} onChange={setFace} end={original} tools={toolsRef} />}
      <div ref={setBody} className="relative flex-1 min-h-0 overflow-hidden flex flex-col">
        {drawingKind ? (
          <Suspense fallback={<LoadingFill />}><WhiteboardEditor key={file.id} file={file} kind={drawingKind} renameRef={drawingRename} /></Suspense>
        ) : isDocument ? (
          <Suspense fallback={<LoadingFill />}>
            <DocumentEditor
              key={file.id}
              file={file}
              files={files}
              mode={mode}
              onMode={setMode}
              onStatus={setStatus}
              history={history}
              onHistory={setHistory}
              actions={documentActions}
            />
          </Suspense>
        ) : isLessonView && lesson.index ? (
          <LessonView
            file={file}
            index={lesson.index}
            files={files}
            title={lesson.index.title ?? fileTitle(file)}
          />
        ) : !lesson.checked ? (
          <LoadingFill />
        ) : (
          /* In-document links open the linked file beside this page. */
          <PreviewChromeProvider value={chrome}>
            <FileViewer
              file={file}
              files={files}
              onOpenFile={openFileSmart}
              pdfViewMode={pdf.viewMode}
              pdfLink={pdf.link}
              locate={locate}
              pdfToolbarEnd={pdfEnd}
              face={face}
              actions={pictureRow ? original : undefined}
            />
          </PreviewChromeProvider>
        )}
        {/* A PDF's toolbar row has room for it, as has a file with two faces
            or a picture; a page has no row. */}
        {original && !pdf.isPdf && !faces && !pictureRow && <PaneCornerAction>{original}</PaneCornerAction>}
      </div>
    </div>
  );
}
