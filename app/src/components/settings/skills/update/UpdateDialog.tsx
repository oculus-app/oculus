import { useEffect, useState } from "react";
import { ArrowSquareOut, CircleNotch } from "@phosphor-icons/react";

import {
  auditUrlFor,
  changeMarks,
  changeSummary,
  harnessSkillDiscard,
  harnessSkillUpdate,
  harnessSkillUpdateReview,
  removedFiles,
  shortCommit,
  updateSpan,
  type Extras,
  type UpdateReview,
} from "@/lib/harness/extras";
import { FilePreview } from "@/components/files/preview/FilePreview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { SkillFiles } from "../SkillDialog";
import { ScriptsNote } from "../add/ReviewStep";

/** The installed skill a check found a newer version of. */
export interface UpdateTarget {
  name: string;
  reviewId: string;
  /** Its `owner/repo[/path]`, for the audit link. */
  source: string;
}

type View = "files" | "compare";

/**
 * An update is a new review: the staged new version in `SkillFiles` with
 * each changed file tagged and removed ones listed, the installed `SKILL.md`
 * beside the new one on request, and Update only after that. Closing without
 * updating discards the staged version; every failure stays in the dialog.
 */
export function UpdateDialog({
  target,
  onClose,
  onUpdated,
}: {
  target: UpdateTarget | null;
  /** `updated` is false when the review was discarded. */
  onClose: (updated: boolean) => void;
  onUpdated: (extras: Extras) => void;
}) {
  const [review, setReview] = useState<UpdateReview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>("files");
  const [picked, setPicked] = useState("");
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReview(null);
    setLoadError(null);
    setView("files");
    setError(null);
    setUpdating(false);
    if (!target) return;
    let live = true;
    harnessSkillUpdateReview(target.reviewId, target.name).then(
      (r) => {
        if (!live) return;
        setReview(r);
        setPicked(r.skillMd);
      },
      (e) => live && setLoadError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [target]);

  const close = (open: boolean) => {
    if (open || !target || updating) return;
    void harnessSkillDiscard(target.reviewId).catch(() => {});
    onClose(false);
  };

  const update = () => {
    if (!target) return;
    setUpdating(true);
    setError(null);
    harnessSkillUpdate(target.reviewId, target.name).then(
      (extras) => {
        onUpdated(extras);
        onClose(true);
      },
      (e) => {
        setUpdating(false);
        setError(String(e));
      },
    );
  };

  const audit = target ? auditUrlFor(target.source, target.name) : null;
  const scripts = review ? review.files.filter((f) => f.script).length : 0;

  return (
    <Dialog open={target != null} onOpenChange={close}>
      <DialogContent
        className="flex h-[min(85vh,760px)] flex-col gap-0 p-0 sm:max-w-5xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <header className="space-y-2 border-b border-border-subtle py-4 pr-12 pl-5">
          <DialogTitle className="truncate">Update {target?.name}?</DialogTitle>
          <DialogDescription>
            {review ? `${updateSpan(review)} ` : ""}You review every change before it is installed.
          </DialogDescription>
          {review && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <PillTabs
                tabs={[
                  { value: "files", label: "Files" },
                  { value: "compare", label: "SKILL.md, before and after" },
                ]}
                value={view}
                onChange={setView}
              />
              <span className="text-[11px] text-muted-foreground tabular-nums">{changeSummary(review.changes)}</span>
            </div>
          )}
        </header>

        {loadError ? (
          <p role="alert" data-selectable className="px-5 py-4 text-[13px] text-destructive">
            Couldn’t read the new version: {loadError}
          </p>
        ) : !review ? (
          <LoadingFill />
        ) : view === "files" ? (
          <SkillFiles
            key={review.skillMd}
            skillPath={review.skillMd}
            picked={picked}
            onPick={setPicked}
            scripts={new Set(review.files.filter((f) => f.script).map((f) => f.rel))}
            sizes
            changes={changeMarks(review)}
            removed={removedFiles(review)}
          />
        ) : (
          <Compare review={review} />
        )}

        <footer className="space-y-3 border-t border-border-subtle px-5 py-3">
          <ScriptsNote count={scripts} verb="Update" />
          {error && (
            <p role="alert" data-selectable className="text-xs text-destructive">
              Couldn’t update it: {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {audit && (
              // The shell opens a web link in the in-app browser (`openLink`).
              <Button asChild variant="ghost" className="text-muted-foreground">
                <a href={audit}>
                  Audits on skills.sh
                  <ArrowSquareOut size={13} />
                </a>
              </Button>
            )}
            <span className="flex-1" />
            <Button variant="outline" onClick={() => close(false)} disabled={updating}>
              Cancel
            </Button>
            <Button onClick={update} disabled={!review || updating} aria-busy={updating}>
              {updating && <CircleNotch size={13} className="animate-spin" />}
              {updating ? "Updating…" : "Update"}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

/** The installed `SKILL.md` and the new one: side by side, stacked when the
 *  dialog is narrower than 34rem. */
function Compare({ review }: { review: UpdateReview }) {
  const sides = [
    { label: "Installed", commit: review.fromCommit, path: review.installedSkillMd },
    { label: "New", commit: review.toCommit, path: review.skillMd },
  ];
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col divide-y divide-border-subtle @[34rem]:flex-row @[34rem]:divide-x @[34rem]:divide-y-0">
        {sides.map((side) => (
          <section key={side.label} aria-label={`${side.label} SKILL.md`} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <h3 className="shrink-0 border-b border-border-subtle px-5 py-2 text-[11px] font-medium text-muted-foreground">
              {side.label} · <span className="tabular-nums">{shortCommit(side.commit)}</span>
            </h3>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <FilePreview source={{ kind: "skill", path: side.path }} name="SKILL.md" />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
