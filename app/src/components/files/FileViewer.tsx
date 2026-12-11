import { useEffect, useMemo, useState, type ReactNode } from "react";
import { File, FileText } from "@phosphor-icons/react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FileChip } from "@/components/markdown/FileChip";
import { ReferenceLink } from "@/components/markdown/ReferenceLink";
import { MD_COMPONENTS } from "@/components/markdown/MdComponents";
import { PDFViewer } from "@/components/files/pdf/PDFViewer";
import { DocPdfGate } from "@/components/files/pdf/DocPdfGate";
import { PdfEndToolbar, PdfToolbarEnd } from "@/components/files/pdf/toolbarEnd";
import { docPdfRelPath, isPdfBacked, parsedMdRelPath } from "@/lib/files/fileTypes";
import { fileKindOf } from "@/lib/files/kinds";
import { openLibraryPath, type FileLocate } from "@/lib/files/openFile";
import { libraryImageSrc, libraryLinkTarget } from "@/lib/files/libraryLinks";
import { useDataDir } from "@/hooks/backend/useDataDir";
import type { DbFile } from "@/lib/db";
import { courseFileHasContent } from "@/lib/files/courseFiles";
import { FileMarkdown } from "@/components/files/FileMarkdown";
import { createPdfMdLink, type PdfMdLink } from "@/components/files/pdf/pdfMdLink";
import { FilePreview, type PreviewFace } from "@/components/files/preview/FilePreview";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { EmbedSubjectProvider } from "@/components/markdown/embed/EmbedSubject";
import { useParseStore } from "@/stores/sync/parseStore";
import { useViewedPriority } from "@/hooks/sync/useViewedPriority";

/** Which face of a parsed PDF shows: the PDF or its markdown. */
export type PdfViewMode = "pdf" | "markdown";

/**
 * PDF ↔ parsed-markdown toggle state, lifted out so the host hands the
 * toggle to the viewer's toolbar row (`pdfToolbarEnd`), and the faces' shared state (`link`: the reading
 * position each restores), fresh per file. Also the "is there markdown?"
 * probe: `mdChecked` holds both controls back until it answers, or
 * `MarkdownUnavailable` would flash on every parsed file. A live parse-status
 * change re-asks, so a parse that lands while the page is open shows its
 * markdown.
 */
export function usePdfMd(file: DbFile | null) {
  const isPdf = file != null && isPdfBacked(file.filename);
  const mdRelPath = file ? parsedMdRelPath(file) : null;
  const [viewMode, setViewMode] = useState<PdfViewMode>("pdf");
  // A new link per file: the deps name the file, which the factory never reads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const link = useMemo(() => createPdfMdLink(), [file?.id, mdRelPath]);
  const [mdExists, setMdExists] = useState(false);
  const [mdChecked, setMdChecked] = useState(false);
  const parseStatus = useParseStore((s) => (file ? s.statuses[file.relative_path] : undefined));
  useViewedPriority(isPdf && file ? file.relative_path : null);

  useEffect(() => {
    setViewMode("pdf");
    setMdExists(false);
    setMdChecked(false);
  }, [file?.id, mdRelPath]);

  // Separate from the reset, so a re-check keeps the last answer on screen.
  useEffect(() => {
    if (!mdRelPath) return;
    let live = true;
    courseFileHasContent(mdRelPath)
      .then((exists) => live && setMdExists(exists))
      .catch(() => live && setMdExists(false))
      .finally(() => live && setMdChecked(true));
    return () => {
      live = false;
    };
  }, [file?.id, mdRelPath, parseStatus]);

  return { isPdf, mdExists, mdChecked, viewMode, setViewMode, link };
}

export function PdfMdToggle({
  value,
  onChange,
}: {
  value: PdfViewMode;
  onChange: (v: PdfViewMode) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      /* Radix clears the value on pressing the active item; ignore that. */
      onValueChange={(v) => v && onChange(v as PdfViewMode)}
      variant="outline"
      size="sm"
      className="text-[11px] shrink-0"
    >
      <ToggleGroupItem
        value="pdf"
        aria-label="View original PDF"
        className="h-6 gap-1 px-2 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
      >
        <File size={11} /> PDF
      </ToggleGroupItem>
      <ToggleGroupItem
        value="markdown"
        aria-label="View parsed markdown"
        className="h-6 gap-1 px-2 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
      >
        <FileText size={11} /> Markdown
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

interface FileViewerProps {
  file: DbFile;
  /** All of the subject's files — used to resolve in-markdown `../` links. */
  files: DbFile[];
  /** Follows a link inside the markdown to another file. */
  onOpenFile: (file: DbFile) => void;
  /** From `usePdfMd` — which face of a parsed PDF to show. */
  pdfViewMode?: PdfViewMode;
  /** From `usePdfMd` — what the faces share. */
  pdfLink?: PdfMdLink;
  /** A cited spot in the PDF (`PDFViewer`). */
  locate?: FileLocate;
  /** A PDF's host controls, at the right end of its toolbar row; the
   *  markdown face keeps the row for them alone. */
  pdfToolbarEnd?: ReactNode;
  /** A picture's or page's face (`hasFaces`), switched in the host's row. */
  face?: PreviewFace;
  /** The host's controls for a file `FilePreview` draws (a picture's row). */
  actions?: ReactNode;
}

/**
 * One library file by its row, adding to `FilePreview` what only a row
 * gives: synced markdown (pages, announcements, threads) with links resolved
 * in the library and its subject's embeds, a PDF's or Office file's PDF ↔
 * Markdown faces and cited spot, and a spreadsheet's parsed text (the
 * `file_view` text until a parse writes it). Every other kind is
 * `FilePreview`'s, by the file's path. The host owns the header; a PDF's
 * toolbar row carries the host's `pdfToolbarEnd` (PdfMdToggle, Draw) on both
 * faces.
 */
export function FileViewer({
  file,
  files,
  onOpenFile,
  pdfViewMode = "pdf",
  pdfLink,
  locate,
  pdfToolbarEnd,
  face,
  actions,
}: FileViewerProps) {
  const viewer = fileKindOf(file.filename).viewer;
  // Office documents render as their converted PDF.
  const pdfRelPath = docPdfRelPath(file);
  const mdRelPath = parsedMdRelPath(file);

  const components = useLibraryMdComponents(file, files, onOpenFile);
  // The subject lets an Echo360 embed in the page resolve and download.
  const markdown = (relPath: string, link?: PdfMdLink) => (
    <EmbedSubjectProvider subjectId={file.subject_id}>
      <FileMarkdown relPath={relPath} components={components} link={link} />
    </EmbedSubjectProvider>
  );

  if (viewer === "markdown") return markdown(file.relative_path);

  if (viewer === "sheet" && mdRelPath) {
    return <SheetFace mdRelPath={mdRelPath} markdown={markdown} file={file} />;
  }

  if ((viewer === "pdf" || viewer === "office") && pdfRelPath) {
    const pdfFace = (path: string) => (
      <PDFViewer
        path={path}
        locate={locate}
        markdownPath={mdRelPath ?? undefined}
        link={mdRelPath ? pdfLink : undefined}
      />
    );
    return (
      <PdfToolbarEnd.Provider value={pdfToolbarEnd}>
        <div className="flex flex-col h-full">
          {pdfViewMode === "markdown" && mdRelPath ? (
            <>
              <PdfEndToolbar />
              {markdown(mdRelPath, pdfLink)}
            </>
          ) : viewer === "office" ? (
            <DocPdfGate path={file.relative_path}>{pdfFace}</DocPdfGate>
          ) : (
            pdfFace(pdfRelPath)
          )}
        </div>
      </PdfToolbarEnd.Provider>
    );
  }

  return <FilePreview source={{ kind: "library", path: file.relative_path }} name={file.filename} face={face} actions={actions} />;
}

/** A spreadsheet as the text its parse wrote beside it, a table per sheet,
 *  or before any parse the tables `file_view` makes. */
function SheetFace({
  file,
  mdRelPath,
  markdown,
}: {
  file: DbFile;
  mdRelPath: string;
  markdown: (relPath: string) => ReactNode;
}) {
  const [parsed, setParsed] = useState<{ path: string; exists: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    courseFileHasContent(mdRelPath)
      .catch(() => false)
      .then((exists) => live && setParsed({ path: mdRelPath, exists }));
    return () => {
      live = false;
    };
  }, [mdRelPath]);
  if (parsed?.path !== mdRelPath) return <LoadingFill />;
  if (parsed.exists) return <>{markdown(mdRelPath)}</>;
  return <FilePreview source={{ kind: "library", path: file.relative_path }} name={file.filename} />;
}

/**
 * `MD_COMPONENTS` for a library file: links to files we hold locally (`../`
 * paths, paths below the file's folder, and raw Canvas `/files/<id>` /
 * `/pages/<slug>` URLs) go to
 * `onOpenFile`, others open externally, and relative images resolve against the
 * file's directory (`app/src/lib/files/libraryLinks.ts`).
 */
export function useLibraryMdComponents(
  file: Pick<DbFile, "relative_path">,
  files: DbFile[],
  onOpenFile: (file: DbFile) => void,
) {
  const dataDir = useDataDir();
  return useMemo(() => {
    return {
      ...MD_COMPONENTS,
      a: ({ href, children }: any) => {
        const target = href ? libraryLinkTarget(href, files, file.relative_path) : undefined;
        if (target) {
          return (
            <FileChip path={target.relative_path} onClick={(newTab) => {
              if (newTab) openLibraryPath(target.relative_path, true);
              else onOpenFile(target);
            }}>
              {children}
            </FileChip>
          );
        }
        return <ReferenceLink href={href}>{children}</ReferenceLink>;
      },
      img: ({ src, alt, ...p }: any) => {
        const resolved = libraryImageSrc(src || "", file.relative_path, dataDir);
        return (
          <img
            className="max-w-full rounded-lg my-3 border border-border"
            src={resolved}
            alt={alt}
            {...p}
          />
        );
      },
    };
  }, [dataDir, file.relative_path, files, onOpenFile]);
}
