import { useState, type ReactNode } from "react";
import { CircleNotch, FolderOpen } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { useSubjects } from "@/hooks/data/useSubjects";
import { archiveExtractAll, type Unpacked } from "@/lib/archive/commands";
import { driveErrorText } from "@/lib/drive/commands";
import { homeOf } from "@/lib/drive/home";
import { listFolder } from "@/lib/drive/listing";
import { baseName } from "@/lib/drive/paths";
import { driveFolderHref } from "@/lib/drive/routes";
import { parseFile } from "@/lib/files/courseFiles";
import { isPipelineFile } from "@/lib/files/fileTypes";
import { openPath } from "@/lib/files/openFile";
import { UPLOADS_CHANGED_EVENT } from "@/lib/files/uploads";
import { openBeside } from "@/lib/shell/tabRouters";

/** What the archive's line says after Extract here, and its link. */
export interface ExtractOutcome {
  text: string;
  action?: ReactNode;
  failed: boolean;
}

/**
 * **Extract here**, for an archive among the student's own files: Rust
 * unpacks it into a new folder beside it, makes the rows and announces
 * `drive-changed` (`archive_extract_all`); this starts the new files'
 * parses as `reconcileOwnFiles` does and says what happened in one line,
 * with the folder a click away in Drive.
 */
export function ExtractHere({ path, onOutcome }: { path: string; onOutcome: (outcome: ExtractOutcome | null) => void }) {
  const { subjects } = useSubjects();
  const [running, setRunning] = useState(false);
  const run = () => {
    setRunning(true);
    onOutcome(null);
    archiveExtractAll(path)
      .then((unpacked) => {
        const home = homeOf(path, subjects);
        if (home) {
          for (const file of unpacked.added) {
            if (isPipelineFile(file.filename)) {
              parseFile(home.id, home.code, file.relative_path).catch((e) => console.warn(`[archive] parse ${file.relative_path}: ${e}`));
            }
          }
        }
        if (unpacked.added.length) window.dispatchEvent(new CustomEvent(UPLOADS_CHANGED_EVENT));
        onOutcome({ text: unpackedText(unpacked), action: <OpenResult path={unpacked.path} />, failed: false });
      })
      .catch((e) => onOutcome({ text: `Couldn't extract it: ${driveErrorText(e)}`, failed: true }))
      .finally(() => setRunning(false));
  };
  return (
    <Button variant="outline" size="xs" disabled={running} onClick={run}>
      {running && <CircleNotch className="animate-spin" aria-hidden />}
      Extract here
    </Button>
  );
}

/** "Unpacked 14 files into lab3.", then what was skipped and why it stopped. */
export function unpackedText({ path, files, skipped, stopped }: Pick<Unpacked, "path" | "files" | "skipped" | "stopped">): string {
  const parts = [`Unpacked ${files} ${files === 1 ? "file" : "files"} into ${baseName(path)}.`];
  if (skipped.length === 1) parts.push(`${baseName(skipped[0].entry)} was skipped: ${skipped[0].why}`);
  else if (skipped.length > 1) parts.push(`${skipped.length} entries were skipped.`);
  if (stopped) parts.push(stopped);
  return parts.join(" ");
}

/** The folder Extract here made, opened in Drive beside the page; a lone
 *  gzip's one file opens in its viewer instead. */
function OpenResult({ path }: { path: string }) {
  const open = () => {
    listFolder(path).then(
      () => openBeside(driveFolderHref(path)),
      () => openPath(path),
    );
  };
  return (
    <button type="button" onClick={open} className="ml-2 inline-flex items-center gap-1 text-brand hover:underline">
      <FolderOpen size={12} aria-hidden />
      Open {baseName(path)}
    </button>
  );
}
