import { useEffect, useState } from "react";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { ReadError } from "@/components/files/preview/views";
import { ViewerNotice } from "@/components/files/preview/ViewerNotice";
import { fileViewProblem } from "@/lib/files/fileView";
import { readPreviewText, type PreviewSource } from "@/lib/files/preview";
import { notebookOf, type Notebook } from "@/lib/jupyter/notebook";
import { NotebookCell } from "./NotebookCell";
import "./jupyter.css";

type Read = { key: string } & ({ notebook: Notebook } | { problem: string } | { error: string });

/**
 * A Jupyter notebook, read-only: markdown cells through the note renderer,
 * code cells highlighted in the kernel's language with their `In [n]`, and
 * the outputs saved under them (`NotebookCell`). The file is read and parsed
 * once, after the first paint (`notebookOf` keeps the parse per text); the
 * pane is the one scroller, a long output clipped behind Show more. Nothing
 * runs. See docs/viewers.md, "A Jupyter notebook shows its saved outputs".
 */
export function JupyterFileViewer({ source, name }: { source: PreviewSource; name: string }) {
  const key = `${source.kind}:${source.path}`;
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    let live = true;
    readPreviewText(source).then(
      (text) => {
        if (!live) return;
        try {
          setRead({ key, notebook: notebookOf(source.path, text) });
        } catch (e) {
          setRead({ key, problem: e instanceof Error ? e.message : String(e) });
        }
      },
      (e) => live && setRead({ key, error: fileViewProblem(String(e)) }),
    );
    return () => {
      live = false;
    };
    // `source` is identified by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (read?.key !== key) return <LoadingFill />;
  if ("error" in read) return <ReadError message={read.error} name={name} source={source} />;
  if ("problem" in read) return <ViewerNotice title={`Oculus can't show ${name}`} reason={read.problem} />;
  const { notebook } = read;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-5 pr-6 pl-2" data-selectable>
        {notebook.cells.map((cell, i) => (
          <NotebookCell key={i} cell={cell} language={notebook.language} path={source.path} />
        ))}
        {notebook.cells.length === 0 && <p className="pl-12 text-[13px] text-muted-foreground">This notebook has no cells.</p>}
      </div>
    </div>
  );
}
