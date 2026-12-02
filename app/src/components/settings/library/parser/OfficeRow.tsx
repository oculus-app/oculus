import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { fmtBytes } from "@/lib/format/format";
import {
  LIBREOFFICE_DOWNLOAD,
  progressText,
  progressValue,
  versionText,
  whereText,
} from "@/lib/office/libreOffice";
import { useLibreOffice } from "@/lib/office/useLibreOffice";
import { openLink } from "@/lib/shell/tabRouters";

/**
 * Settings → Parsing's "Office documents": which LibreOffice makes Office
 * files' PDFs. Not installed (Download, with its size) · Downloading (the
 * viewer card's bar, Cancel) · Found (version, where) · Managed by Oculus
 * (version, Remove). The status call runs `soffice --version` locally and
 * nothing else; only Download reaches the network.
 */
export function OfficeRow() {
  const { status, live, failed, problem, cancelling, removing, download, cancel, remove } = useLibreOffice();

  let side;
  if (live) {
    side = (
      <>
        <span className="text-xs text-muted-foreground tabular-nums">
          {live.phase === "installing" ? "Installing…" : progressText(live)}
        </span>
        <Button variant="outline" size="xs" disabled={cancelling} onClick={() => void cancel()}>
          Cancel
        </Button>
      </>
    );
  } else if (!status) {
    side = <span className="text-xs text-muted-foreground">{problem ? "Couldn't check" : "Checking…"}</span>;
  } else if (status.found && status.managed) {
    side = (
      <>
        <span className="text-xs text-muted-foreground">
          <span className="text-success">{versionText(status.version)}</span> · managed by Oculus
        </span>
        <Button variant="outline" size="xs" disabled={removing} onClick={() => void remove()}>
          {removing ? "Removing…" : "Remove"}
        </Button>
      </>
    );
  } else if (status.found) {
    side = (
      <span className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 text-success">{versionText(status.version)}</span>
        {status.path && (
          <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={status.path}>
            {whereText(status.path)}
          </span>
        )}
      </span>
    );
  } else {
    side = (
      <>
        <span className="text-xs text-muted-foreground">Not installed</span>
        {status.downloadBytes != null ? (
          <Button variant="outline" size="xs" onClick={() => void download()}>
            {failed ? "Try again" : "Download"}
            {!failed && (
              <span className="font-normal text-muted-foreground tabular-nums">{fmtBytes(status.downloadBytes)}</span>
            )}
          </Button>
        ) : (
          <Button variant="outline" size="xs" onClick={() => void openLink(LIBREOFFICE_DOWNLOAD)}>
            Get LibreOffice
          </Button>
        )}
      </>
    );
  }

  const note = failed ?? problem;
  return (
    <div className="py-2">
      <div className="settings-row flex items-center justify-between gap-4">
        <div>
          <p className="text-xs text-foreground">Office documents</p>
          <p className="text-[11px] text-muted-foreground">
            Word and PowerPoint files are shown as PDFs through LibreOffice.
          </p>
        </div>
        <div className="settings-actions flex min-w-0 items-center gap-2">{side}</div>
      </div>
      {live && <Progress value={progressValue(live)} className="mt-2 h-1" aria-label="LibreOffice download" />}
      {note && (
        <p className="mt-2 text-[11px] leading-relaxed text-destructive" data-selectable>
          {note}
        </p>
      )}
    </div>
  );
}
