import { useEffect, useState } from "react";
import { FolderOpen } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { fmtBytes } from "@/lib/format/format";
import { fileView, fileViewProblem } from "@/lib/files/fileView";
import { fileKindOf } from "@/lib/files/kinds";
import { cn } from "@/lib/utils";
import { REVEAL_LABEL, revealPreview, type PreviewSource } from "@/lib/files/preview";
import { inViewCache } from "@/lib/files/statePaths";
import { OpenOutsideButton, useDefaultApp } from "./OpenOutside";

/**
 * A file the app has no viewer for, on its own page: the kind's icon, the
 * file's name, its kind and size, then **Open in *App*** (the one click that
 * leaves Oculus) and Show in Finder. A skill's file has no Open: the
 * commands take data-dir paths only; nor has an archive's entry in the view
 * cache, which Rust never hands to another app. The buttons sit either
 * side of the centre, so the app's name arriving moves nothing else.
 * `reason` says why a file of a kind that has a viewer can't be shown (an
 * e-book with DRM).
 */
export function NoViewer({ name, source, reason }: { name: string; source: PreviewSource; reason?: string }) {
  const kind = fileKindOf(name);
  const Icon = kind.icon;
  const library = source.kind === "library";
  const opens = library && !inViewCache(source.path);
  const [problem, setProblem] = useState<string | null>(null);
  const size = useSize(library ? source.path : null, setProblem);

  const reveal = (
    <Button
      variant="outline"
      className="max-w-full min-w-0"
      onClick={() => {
        setProblem(null);
        revealPreview(source).catch((e) => setProblem(String(e)));
      }}
    >
      <FolderOpen size={14} aria-hidden />
      <span className="min-w-0 truncate">{REVEAL_LABEL}</span>
    </Button>
  );

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-14 text-center">
      <Icon size={40} weight="light" className={cn("shrink-0", kind.tone)} aria-hidden />
      <div className="flex max-w-full min-w-0 flex-col gap-0.5">
        <p className="truncate text-[13px] font-medium text-foreground" title={name}>
          {name}
        </p>
        <p className="text-[12px] text-muted-foreground tabular-nums">
          {kind.label}
          {size != null && ` · ${fmtBytes(size)}`}
        </p>
      </div>
      {reason && <p className="max-w-96 text-[12.5px] text-muted-foreground">{reason}</p>}
      {opens ? (
        <div className="grid w-full max-w-[480px] grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <div className="flex min-w-0 justify-end">
            <OpenOutsideBy path={source.path} onProblem={setProblem} />
          </div>
          <div className="flex min-w-0 justify-start">{reveal}</div>
        </div>
      ) : (
        reveal
      )}
      {problem && (
        <p role="alert" className="max-w-96 text-[12.5px] text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The button, with `default_app` asked once for this page. */
function OpenOutsideBy({ path, onProblem }: { path: string; onProblem: (problem: string | null) => void }) {
  const app = useDefaultApp(path);
  return <OpenOutsideButton path={path} app={app} onProblem={onProblem} />;
}

/** The file's size from `file_view`, once per page; a refusal (gone, outside
 *  the library) is said on the page's problem line. */
function useSize(path: string | null, onProblem: (problem: string | null) => void): number | null {
  const [size, setSize] = useState<{ path: string; bytes: number } | null>(null);
  useEffect(() => {
    if (path == null) return;
    let live = true;
    fileView(path).then(
      (view) => live && setSize({ path, bytes: view.size }),
      (e) => live && onProblem(fileViewProblem(String(e))),
    );
    return () => {
      live = false;
    };
    // `onProblem` is a state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  return size?.path === path ? size.bytes : null;
}
