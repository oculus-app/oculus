import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PaneToolbar } from "@/components/tabs/PaneHeader";
import { usePreviewChrome } from "@/components/files/preview/chrome";
import { ViewerNotice } from "@/components/files/preview/ViewerNotice";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { archiveExtract, archiveList, type ArchiveListing } from "@/lib/archive/commands";
import { rememberEntry } from "@/lib/archive/entries";
import { archiveRows, archiveTree, fileCount, listingNote, toggleFolder, type ArchiveNode } from "@/lib/archive/tree";
import { fileView, fileViewProblem } from "@/lib/files/fileView";
import { isOwnPath } from "@/lib/files/libraryLayout";
import { openPath } from "@/lib/files/openFile";
import { inViewCache } from "@/lib/files/statePaths";
import { fmtBytes } from "@/lib/format/format";
import { ArchiveEntryRow, ARCHIVE_COLS } from "./ArchiveEntryRow";
import { ExtractHere, type ExtractOutcome } from "./ExtractHere";

/**
 * What an archive holds, listed as Drive lists a folder (Name, Modified,
 * Size; the kind's glyph and ↗ per entry), folders opening in place, the
 * pane the one scroller. Rust reads it (`archive_list`); a click writes the
 * entry to the view cache (`archive_extract`) and opens it in its own
 * viewer beside the page, ⌘-click in a tab. **Extract here** unpacks an
 * archive among the student's own files beside it. See docs/viewers.md,
 * "Archives and e-books are read in Rust".
 */
export function ArchiveFileViewer({ path, actions }: { path: string; actions?: ReactNode }) {
  const listing = useListing(path);
  const size = useArchiveSize(path);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ExtractOutcome | null>(null);
  const tree = useMemo(() => (listing && "entries" in listing ? archiveTree(listing.entries) : []), [listing]);
  const rows = useMemo(() => archiveRows(tree, open), [tree, open]);

  const setMeta = usePreviewChrome()?.setMeta;
  const files = listing && "entries" in listing ? fileCount(listing.entries) : null;
  useEffect(() => {
    if (files == null) return;
    setMeta?.([`${files} ${files === 1 ? "file" : "files"}`, size != null ? fmtBytes(size) : ""].filter(Boolean).join(" · "));
  }, [setMeta, files, size]);

  if (!listing) return <LoadingFill />;
  if ("error" in listing) return <ViewerNotice title="Oculus can't list this archive" reason={listing.error} />;

  const openEntry = (node: ArchiveNode, newTab: boolean) => {
    if (node.dir) {
      setOpen((o) => toggleFolder(o, node.path));
      return;
    }
    setProblem(null);
    setBusy(node.path);
    archiveExtract(path, node.path)
      .then((cached) => {
        rememberEntry(cached, path);
        openPath(cached, { newTab });
      })
      .catch((e) => setProblem(`Couldn't open ${node.name}: ${fileViewProblem(String(e))}`))
      .finally(() => setBusy((b) => (b === node.path ? null : b)));
  };

  const note = listingNote(listing);
  const own = isOwnPath(path) && !inViewCache(path);
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <PaneToolbar
        end={
          <>
            {own && <ExtractHere path={path} onOutcome={setOutcome} />}
            {actions}
          </>
        }
      >
        {note && (
          <span className="truncate text-[12px] text-muted-foreground" title={note}>
            {note}
          </span>
        )}
      </PaneToolbar>
      {outcome && (
        <p
          role={outcome.failed ? "alert" : "status"}
          className={`border-b border-border-subtle px-5 py-2 text-[12.5px] ${outcome.failed ? "text-destructive" : "text-muted-foreground"}`}
        >
          {outcome.text}
          {outcome.action}
        </p>
      )}
      {problem && (
        <p role="alert" className="border-b border-border-subtle px-5 py-2 text-[12.5px] text-destructive">
          {problem}
        </p>
      )}
      <div className="min-h-0 flex-1">
        <GridTable
          cols={ARCHIVE_COLS}
          header={<ArchiveHeader />}
          empty={rows.length ? undefined : "This archive is empty."}
        >
          <div role="tree" aria-label="Archive contents" className="divide-y divide-border-subtle">
            {rows.map((row) => (
              <ArchiveEntryRow key={row.node.path} row={row} busy={busy === row.node.path} onOpen={openEntry} />
            ))}
          </div>
        </GridTable>
      </div>
    </div>
  );
}

/** Name, Modified and Size; a narrow pane keeps Name and Size, as the side
 *  panel's mockup has it. */
function ArchiveHeader() {
  return (
    <>
      <HeaderLabels labels={["Name"]} />
      <span className="hidden text-right text-[11px] font-medium text-muted-foreground @[30rem]:block">Modified</span>
      <span className="text-right text-[11px] font-medium text-muted-foreground">Size</span>
    </>
  );
}

type Listed = ArchiveListing | { error: string };

function useListing(path: string): Listed | null {
  const [state, setState] = useState<{ path: string; listed: Listed } | null>(null);
  useEffect(() => {
    let live = true;
    archiveList(path).then(
      (listing) => live && setState({ path, listed: listing }),
      (e) => live && setState({ path, listed: { error: fileViewProblem(String(e)) } }),
    );
    return () => {
      live = false;
    };
  }, [path]);
  return state?.path === path ? state.listed : null;
}

/** The archive's own size, for the header's meta. */
function useArchiveSize(path: string): number | null {
  const [state, setState] = useState<{ path: string; size: number } | null>(null);
  useEffect(() => {
    let live = true;
    fileView(path).then(
      (view) => live && setState({ path, size: view.size }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [path]);
  return state?.path === path ? state.size : null;
}
