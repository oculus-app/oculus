import type { ReactNode } from "react";
import { PDFViewer } from "@/components/files/pdf/PDFViewer";
import { DocPdfGate } from "@/components/files/pdf/DocPdfGate";
import { PdfToolbarEnd } from "@/components/files/pdf/toolbarEnd";
import { VideoFileViewer } from "@/components/files/VideoFileViewer";
import { PaneCornerAction } from "@/components/tabs/PaneHeader";
import type { FileLocate } from "@/lib/files/openFile";
import { previewViewer, type PreviewSource } from "@/lib/files/preview";
import type { PreviewFace } from "./faces";
import { NoViewer } from "./NoViewer";
import { AudioFileViewer } from "@/components/files/AudioFileViewer";
import { PictureViewer } from "./PictureViewer";
import { ArchiveFileViewer } from "@/components/files/archive/ArchiveFileViewer";
import { EbookFileViewer } from "@/components/files/ebook/EbookFileViewer";
import { JupyterFileViewer } from "@/components/files/jupyter/JupyterFileViewer";
import { AskedFile, CodeView, Page, PreviewMarkdown, SheetText, WithText } from "./views";
import { ViewedPriority } from "@/hooks/sync/useViewedPriority";

export { FaceToggle, FacesToolbar, usePreviewFace, type PreviewFace } from "./faces";
export { hasFaces } from "@/lib/files/preview";
export { PreviewChromeProvider, usePreviewChromeHost } from "./chrome";

/**
 * One file by its path, read-only, in the viewer its kind names
 * (`previewViewer`, from the table in `lib/files/kinds/`): a PDF in the PDF
 * viewer (at `locate`), an Office file as the PDF `file_view` makes, a
 * spreadsheet as its text tables, a video or a sound in the media player,
 * markdown rendered as a library file is, a picture fitted and zoomable as
 * an `<img>` (an SVG's scripts never run), an HTML page in the chat's
 * sandboxed frame, code and text in `CodeEditor`, a name no kind claims as
 * text if `file_view` finds it is, a Jupyter notebook's cells and saved
 * outputs, an archive's entries and an e-book's chapters as Rust reads
 * them, and the no-viewer page (`NoViewer`) for the rest. A skill's file shows as its text: the asset protocol reaches
 * only the data dir. The host owns the header and `face`, and may lend the
 * viewer its chrome (`PreviewChromeProvider`); `actions` (Show in Finder) go
 * at the end of a PDF's, a picture's, an archive's or an e-book's toolbar
 * row or in the corner over the file, and the no-viewer page has its own.
 */
export function FilePreview({
  source,
  name,
  face = "view",
  locate,
  actions,
}: {
  source: PreviewSource;
  name: string;
  face?: PreviewFace;
  locate?: FileLocate;
  actions?: ReactNode;
}) {
  const viewer = previewViewer(name, source.kind);
  const { path } = source;
  const libraryPath = source.kind === "library" ? path : null;
  const corner = (view: ReactNode) => (
    <>
      {view}
      {actions && <PaneCornerAction>{actions}</PaneCornerAction>}
    </>
  );
  const text = (render: (text: string) => ReactNode) =>
    corner(<WithText source={source} name={name}>{render}</WithText>);

  switch (viewer) {
    case "pdf":
      return (
        <PdfToolbarEnd.Provider value={actions}>
          {libraryPath && <ViewedPriority path={libraryPath} />}
          <PDFViewer path={path} locate={locate} />
        </PdfToolbarEnd.Provider>
      );
    case "office":
      return (
        <PdfToolbarEnd.Provider value={actions}>
          {libraryPath && <ViewedPriority path={libraryPath} />}
          <DocPdfGate path={path}>{(pdf) => <PDFViewer path={pdf} locate={locate} />}</DocPdfGate>
        </PdfToolbarEnd.Provider>
      );
    case "sheet":
      return corner(<SheetText path={path} name={name} />);
    case "video":
      return <VideoFileViewer path={path} />;
    case "audio":
      return corner(<AudioFileViewer path={path} name={name} />);
    case "markdown":
      return text((t) => <PreviewMarkdown text={t} />);
    case "picture":
      if (face === "view") return <PictureViewer path={path} name={name} actions={actions} />;
      return text((t) => <CodeView text={t} name={name} grammar />);
    case "page":
      if (face === "view") return text((t) => <Page path={path} html={t} name={name} />);
      return text((t) => <CodeView text={t} name={name} grammar />);
    case "code":
      return text((t) => <CodeView text={t} name={name} grammar />);
    case "text":
      return text((t) => <CodeView text={t} name={name} grammar={false} />);
    case "jupyter":
      return corner(<JupyterFileViewer source={source} name={name} />);
    case "archive":
      return <ArchiveFileViewer path={path} actions={actions} />;
    case "ebook":
      return <EbookFileViewer path={path} name={name} actions={actions} />;
    case "ask":
      return <AskedFile path={path} name={name} actions={actions} />;
    case "none":
      return <NoViewer name={name} source={source} />;
  }
}
