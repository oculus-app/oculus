import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FolderOpen, ArrowsOutSimple, CircleNotch, FileHtml } from "@phosphor-icons/react";
import { useDataDir } from "@/hooks/backend/useDataDir";
import { readCourseFile } from "@/lib/files/courseFiles";
import { isDark, subscribeDark } from "@/lib/ui/themes";
import { IconAction } from "@/components/markdown/embed/IconAction";
import { SaveToDriveAction } from "@/components/harness/save/SaveToDriveAction";
import { PageViewer } from "@/components/markdown/embed/PageViewer";
import { baseHref, prepare } from "@/components/markdown/embed/pagePrepare";
import { usePageHeight } from "@/components/markdown/embed/usePageHeight";
import { REVEAL_LABEL } from "@/lib/files/preview";
import { basename, revealEmbed, sourceOf } from "@/components/markdown/embed/shared";
import { SandboxFrame } from "@/components/markdown/frame/SandboxFrame";
import { useKitBase } from "@/components/markdown/widget/useWidgetSources";

export function EmbedPage({ path, alt }: { path: string; alt?: string }) {
  const dataDir = useDataDir();
  const dark = useSyncExternalStore(subscribeDark, isDark);
  const [source, setSource] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const kit = useKitBase();
  const title = alt || basename(path);

  useEffect(() => {
    let live = true;
    setSource(null);
    setFailed(false);
    readCourseFile(path).then(
      (text) => live && setSource(text),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [path]);

  // A theme flip rebuilds the document (and reloads the frame) so the
  // injected scheme follows; the last height holds until it reports again.
  const doc = useMemo(
    () => {
      if (source == null || !dataDir) return null;
      const base = baseHref(dataDir, path);
      return {
        inline: prepare(source, base, dark, true),
        expanded: prepare(source, base, dark),
      };
    },
    [source, dataDir, path, dark],
  );

  const height = usePageHeight(frame, doc);

  return (
    <span
      data-md={sourceOf(path, alt)}
      className="my-3 block overflow-hidden rounded-lg border border-border bg-card"
    >
      <span className="flex h-8 min-w-0 select-none items-center gap-1.5 border-b border-border pr-1 pl-2.5 text-xs text-muted-foreground">
        <FileHtml size={14} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate" title={path}>
          {title}
        </span>
        <SaveToDriveAction path={path} look="icon" />
        <IconAction label="Expand" onClick={() => setOpen(true)} disabled={!doc || !kit?.base}>
          <ArrowsOutSimple size={13} />
        </IconAction>
        <IconAction label={REVEAL_LABEL} onClick={() => revealEmbed(path)}>
          <FolderOpen size={13} />
        </IconAction>
      </span>
      {failed ? (
        <span className="block px-3 py-3 text-xs break-all text-muted-foreground">
          Couldn't read {path}
        </span>
      ) : kit?.error ? (
        <span className="block px-3 py-3 text-xs break-all text-muted-foreground">
          Couldn't show {path}: {kit.error}
        </span>
      ) : doc == null || !kit?.base ? (
        <span style={{ height }} className="flex items-center justify-center text-muted-foreground">
          <CircleNotch size={14} className="animate-spin" />
        </span>
      ) : (
        <SandboxFrame
          frameRef={frame}
          doc={doc.inline}
          kitBase={kit.base}
          title={title}
          style={{ height }}
          className="block w-full border-0"
        />
      )}
      {doc != null && kit?.base && (
        <PageViewer doc={doc.expanded} kitBase={kit.base} title={title} path={path} open={open} onOpenChange={setOpen} />
      )}
    </span>
  );
}
