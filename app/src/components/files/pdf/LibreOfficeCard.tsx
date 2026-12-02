import { useState } from "react";
import { ArrowSquareOut, DownloadSimple } from "@phosphor-icons/react";
import { OpenOutsideButton, useDefaultApp } from "@/components/files/preview/OpenOutside";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { fmtBytes } from "@/lib/format/format";
import { fileKindOf } from "@/lib/files/kinds";
import { LIBREOFFICE_DOWNLOAD, progressText, progressValue } from "@/lib/office/libreOffice";
import { useLibreOffice } from "@/lib/office/useLibreOffice";
import { openLink } from "@/lib/shell/tabRouters";

/**
 * An Office file with no LibreOffice to make its PDF, laid out as the
 * no-viewer page: the kind's icon and the file's name, then **Download
 * LibreOffice** (its size) and **Open in *App***. While the download runs
 * the card shows it, shared with every other card and Settings → Parsing
 * (`useLibreOfficeStore`); `DocPdfGate` converts once LibreOffice is found.
 * Where Oculus downloads no copy (Windows, Linux) the button opens
 * LibreOffice's own download page instead, and Convert again asks once it is
 * installed.
 */
export function LibreOfficeCard({ path, onConvert }: { path: string; onConvert: () => void }) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const Icon = fileKindOf(name).icon;
  const { status, live, failed, cancelling, download, cancel } = useLibreOffice();
  const app = useDefaultApp(path);
  const [problem, setProblem] = useState<string | null>(null);
  const bytes = status?.downloadBytes ?? null;
  const open = <OpenOutsideButton path={path} app={app} onProblem={setProblem} />;

  let line = "Needs LibreOffice to show Office documents";
  if (live) line = live.phase === "installing" ? "Installing LibreOffice" : "Downloading LibreOffice";
  else if (status && bytes == null) line = "Install LibreOffice to show Office documents";

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-card px-6 text-center">
      <Icon size={40} weight="light" className="shrink-0 text-muted-foreground" aria-hidden />
      <div className="flex max-w-full min-w-0 flex-col gap-0.5">
        <p className="truncate text-[13px] font-medium text-foreground" title={name}>
          {name}
        </p>
        <p className="text-[12px] text-muted-foreground">{line}</p>
      </div>

      {live ? (
        <>
          <div className="flex w-56 flex-col gap-1.5">
            <Progress value={progressValue(live)} className="h-1" aria-label={line} />
            <div className="flex items-center justify-between text-[12px] text-muted-foreground tabular-nums">
              <span>{live.phase === "installing" ? "Installing…" : progressText(live)}</span>
              <button
                type="button"
                className="cursor-pointer hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                disabled={cancelling}
                onClick={() => void cancel()}
              >
                Cancel
              </button>
            </div>
          </div>
          {open}
        </>
      ) : (
        <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
          {status && bytes != null && (
            <Button onClick={() => void download()}>
              <DownloadSimple size={14} aria-hidden />
              {failed ? "Try again" : "Download LibreOffice"}
              {!failed && <span className="font-normal opacity-70 tabular-nums">{fmtBytes(bytes)}</span>}
            </Button>
          )}
          {status && bytes == null && (
            <>
              <Button variant="outline" onClick={() => void openLink(LIBREOFFICE_DOWNLOAD)}>
                <ArrowSquareOut size={14} aria-hidden />
                Get LibreOffice
              </Button>
              <Button variant="outline" onClick={onConvert}>
                Convert again
              </Button>
            </>
          )}
          {open}
        </div>
      )}

      {(failed || problem) && (
        <p role="alert" className="max-w-96 text-[12.5px] text-destructive">
          {failed ?? problem}
        </p>
      )}
    </div>
  );
}
