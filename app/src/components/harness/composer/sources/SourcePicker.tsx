import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CaretDown, CaretLeft, CaretRight, Check, Folder, FolderOpen } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { SideNavSearch } from "@/components/ui/layout/SideNav";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import {
  listMentionFolder,
  searchMentionFiles,
  searchMentionFolders,
  type MentionFile,
  type MentionFolder,
  type MentionFolderContents,
} from "@/lib/db";
import { fileReferenceAppearance } from "@/lib/files/referenceAppearance";
import { fileTitle, folderTitle } from "@/lib/files/openFile";
import { displayCode } from "@/lib/format/format";
import { sourceKey, toggleSource, type SourceRef } from "@/lib/harness";
import { cn } from "@/lib/utils";

/** The most folders and files a search lists; the rest are found by typing. */
const FOLDERS = 50;
const FILES = 30;
/** A row's left edge, and how far each opened folder above it moves it in. */
const ROW_INSET = 8;
const DEPTH_STEP = 14;
const inset = (depth: number) => ({ paddingLeft: ROW_INSET + depth * DEPTH_STEP });

const ROW =
  "flex w-full cursor-default items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground";

/**
 * The picker behind "Add file or folder": the folders and files the composer's
 * `@` offers (`lib/db/mentions.ts`), inside the chat's subject. A press adds a
 * row or takes it off, so several are picked in one visit; a folder's arrow,
 * or ArrowRight and ArrowLeft on its row, opens and closes it in place.
 */
export function SourcePicker({
  subjectId,
  items,
  query,
  onQuery,
  onChange,
  onBack,
}: {
  subjectId: number | null;
  items: SourceRef[];
  /** Held by the caller, whose Escape leaves the page only once it is empty. */
  query: string;
  onQuery: (query: string) => void;
  onChange: (items: SourceRef[]) => void;
  onBack: () => void;
}) {
  const [found, setFound] = useState<{ folders: MentionFolder[]; files: MentionFile[] } | null>(null);
  const [failed, setFailed] = useState(false);
  /** The open folders' contents, by path. */
  const [opened, setOpened] = useState<Record<string, MentionFolderContents>>({});
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useScrollFade(list, "y");
  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    let live = true;
    Promise.all([searchMentionFolders(subjectId, query, FOLDERS), searchMentionFiles(subjectId, query, FILES)])
      .then(([folders, files]) => {
        if (!live) return;
        setFound({ folders, files });
        setFailed(false);
      })
      .catch((e) => {
        console.error("source search failed", e);
        if (live) setFailed(true);
      });
    return () => void (live = false);
  }, [subjectId, query]);

  const open = (path: string) => {
    listMentionFolder(path)
      .then((inside) => setOpened((held) => ({ ...held, [path]: inside })))
      .catch((e) => console.error("source folder read failed", e));
  };
  const close = (path: string) =>
    setOpened((held) => {
      const next = { ...held };
      delete next[path];
      return next;
    });

  const listed = new Set(items.map(sourceKey));
  const check = (source: SourceRef) => (
    <Check className={cn("ml-auto size-3.5 shrink-0", listed.has(sourceKey(source)) ? "opacity-100" : "opacity-0")} />
  );

  const fileRow = (file: MentionFile, depth: number) => {
    const source = { fileId: file.id, path: file.relative_path };
    const { Icon, tone } = fileReferenceAppearance(file, file.relative_path);
    return (
      <button
        key={`file:${depth > 0 ? "in:" : ""}${file.id}`}
        type="button"
        aria-pressed={listed.has(sourceKey(source))}
        onClick={() => onChange(toggleSource(items, source))}
        style={inset(depth)}
        title={file.relative_path}
        className={ROW}
      >
        {/* The folder arrow's column, left blank so glyphs line up. */}
        <span className="size-3.5 shrink-0" />
        <Icon size={12} className={cn("shrink-0", tone)} />
        <span className="truncate">{fileTitle(file)}</span>
        {/* Under an opened folder the subject is already above it. */}
        {subjectId == null && depth === 0 && (
          <span className="shrink-0 pl-1 text-[10px] text-muted-foreground/70">{displayCode(file.subject_code)}</span>
        )}
        {check(source)}
      </button>
    );
  };

  const folderRow = (folder: MentionFolder, depth: number): ReactNode => {
    const source = { path: folder.path };
    const inside = opened[folder.path];
    const Arrow = inside ? CaretDown : CaretRight;
    const Glyph = inside ? FolderOpen : Folder;
    const keys = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && !inside) open(folder.path);
      else if (e.key === "ArrowLeft" && inside) close(folder.path);
      else return;
      e.preventDefault();
    };
    return (
      <div key={folder.path}>
        <button
          type="button"
          aria-pressed={listed.has(sourceKey(source))}
          aria-expanded={!!inside}
          onClick={() => onChange(toggleSource(items, source))}
          onKeyDown={keys}
          style={inset(depth)}
          title={folder.path}
          className={ROW}
        >
          {/* Not a button: the row is one, and WebKit drops a nested button's clicks. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                role="button"
                aria-label={inside ? "Close folder" : "Open folder"}
                onClick={(e) => {
                  e.stopPropagation();
                  if (inside) close(folder.path);
                  else open(folder.path);
                }}
                className="flex size-3.5 shrink-0 items-center justify-center rounded hover:bg-border hover:text-foreground"
              >
                <Arrow size={9} weight="bold" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{inside ? "Close folder (←)" : "Open folder (→)"}</TooltipContent>
          </Tooltip>
          <Glyph size={12} weight="fill" className="shrink-0" />
          <span className="truncate">{folderTitle(folder.path)}</span>
          {check(source)}
        </button>
        {inside && (
          <>
            {inside.folders.map((f) => folderRow(f, depth + 1))}
            {inside.files.map((f) => fileRow(f, depth + 1))}
            {inside.more > 0 && <Line depth={depth + 1}>{`${inside.more} more files. Type a name to find one.`}</Line>}
            {!inside.folders.length && !inside.files.length && <Line depth={depth + 1}>Nothing here to add.</Line>}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1 border-b border-border-subtle px-1.5 py-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Back"
          className="size-6 p-0 text-muted-foreground hover:text-foreground has-[>svg]:px-0"
          onClick={onBack}
        >
          <CaretLeft className="size-3.5" />
        </Button>
        <span className="text-xs text-foreground">Add file or folder</span>
      </div>
      <SideNavSearch
        value={query}
        onChange={onQuery}
        onEnter={() => {}}
        placeholder="Search files and folders"
        inputRef={input}
        className="py-2"
      />
      <div ref={list} className="max-h-56 overflow-y-auto px-1 pb-1">
        {failed ? (
          <Line depth={0}>The library could not be searched.</Line>
        ) : !found ? null : !found.folders.length && !found.files.length ? (
          <Line depth={0}>No matching files or folders.</Line>
        ) : (
          <>
            {found.folders.length > 0 && <Heading>Folders</Heading>}
            {found.folders.map((f) => folderRow(f, 0))}
            {found.files.length > 0 && <Heading>Files</Heading>}
            {found.files.map((f) => fileRow(f, 0))}
          </>
        )}
      </div>
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1 pb-1 text-[11px] text-muted-foreground">{children}</div>;
}

function Line({ depth, children }: { depth: number; children: ReactNode }) {
  return (
    <div style={inset(depth)} className="py-1.5 pr-2 text-[11px] text-muted-foreground">
      {children}
    </div>
  );
}
