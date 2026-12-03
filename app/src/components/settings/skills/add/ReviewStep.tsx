import { useState } from "react";
import { ArrowSquareOut, CircleNotch, Warning } from "@phosphor-icons/react";

import {
  fileSize,
  scriptCount,
  shortCommit,
  sourceLabel,
  type ReviewSkill,
  type SkillReview,
} from "@/lib/harness/extras";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { SkillFiles } from "../SkillDialog";
import { CLASH_NOTE } from "./PickStep";

/**
 * One picked skill before anything installs: where it comes from and the
 * commit it stays at, its files in `SkillFiles` (scripts marked, sizes), a
 * line counting its scripts, and its audit page on skills.sh. With several
 * picks the student steps through each to reach Install. A taken name asks
 * for another in "Install as", checked as it is typed.
 */
export function ReviewStep({
  review,
  picks,
  at,
  onAt,
  names,
  problems,
  onName,
  busy,
  error,
  onBack,
  onInstall,
}: {
  review: SkillReview;
  /** The picked skills, in the review's order. */
  picks: ReviewSkill[];
  at: number;
  onAt: (at: number) => void;
  /** "Install as" names, for picks whose own name is taken. */
  names: ReadonlyMap<string, string>;
  /** Why each "Install as" name cannot be used, by skill name. */
  problems: ReadonlyMap<string, string>;
  onName: (skill: string, name: string) => void;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onInstall: () => void;
}) {
  const skill = picks[at];
  const [file, setFile] = useState<Record<string, string>>({});
  const scripts = scriptCount(skill);
  const total = skill.files.reduce((n, f) => n + f.size, 0);
  const last = at === picks.length - 1;
  const problem = problems.get(skill.name) ?? null;
  const blocked = busy || (last ? problems.size > 0 : problem != null);
  const fieldId = `install-as-${skill.name}`;

  return (
    <>
      <header className="space-y-2 border-b border-border-subtle py-4 pr-12 pl-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <DialogTitle className="truncate">Install {skill.name}?</DialogTitle>
          {picks.length > 1 && (
            <PillTabs
              tabs={picks.map((p, i) => ({ value: String(i), label: p.name }))}
              value={String(at)}
              onChange={(v) => onAt(Number(v))}
            />
          )}
        </div>
        <DialogDescription>
          From {sourceLabel(review.source)} at commit <span className="tabular-nums">{shortCommit(review.commit)}</span>.
          It stays at this version until you update it.
        </DialogDescription>
        {skill.clash && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5">
            <label htmlFor={fieldId} className="text-xs text-foreground">
              Install as
            </label>
            <Input
              id={fieldId}
              className="h-7 w-56"
              value={names.get(skill.name) ?? ""}
              aria-invalid={problem != null}
              aria-describedby={`${fieldId}-note`}
              onChange={(e) => onName(skill.name, e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <span
              id={`${fieldId}-note`}
              className={problem ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            >
              {problem ?? `${skill.name}: ${CLASH_NOTE[skill.clash]}.`}
            </span>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {skill.files.length} {skill.files.length === 1 ? "file" : "files"} · {fileSize(total)}
        </p>
      </header>

      <SkillFiles
        key={skill.skillMd}
        skillPath={skill.skillMd}
        picked={file[skill.name] ?? skill.skillMd}
        onPick={(path) => setFile((f) => ({ ...f, [skill.name]: path }))}
        scripts={new Set(skill.files.filter((f) => f.script).map((f) => f.rel))}
        sizes
      />

      <footer className="space-y-3 border-t border-border-subtle px-5 py-3">
        <ScriptsNote count={scripts} verb="Install" />
        {error && (
          <p role="alert" data-selectable className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {/* The shell opens a web link in the in-app browser (`openLink`). */}
          <Button asChild variant="ghost" className="text-muted-foreground">
            <a href={review.auditUrl}>
              Audits on skills.sh
              <ArrowSquareOut size={13} />
            </a>
          </Button>
          <span className="flex-1" />
          <Button variant="outline" onClick={at > 0 ? () => onAt(at - 1) : onBack} disabled={busy}>
            Back
          </Button>
          {last ? (
            <Button onClick={onInstall} disabled={blocked} aria-busy={busy}>
              {busy && <CircleNotch size={13} className="animate-spin" />}
              {busy ? "Installing…" : picks.length > 1 ? `Install ${picks.length} skills` : "Install"}
            </Button>
          ) : (
            <Button onClick={() => onAt(at + 1)} disabled={blocked}>
              Next
            </Button>
          )}
        </div>
      </footer>
    </>
  );
}

/** The line counting a skill's scripts, before anything installs or updates. */
export function ScriptsNote({ count, verb }: { count: number; verb: "Install" | "Update" }) {
  if (count === 0) return null;
  return (
    <p className="flex items-start gap-2 text-xs text-foreground">
      <Warning size={14} weight="fill" className="mt-px shrink-0 text-warning" aria-hidden />
      <span>
        This skill has <span className="tabular-nums">{count}</span> {count === 1 ? "script" : "scripts"}. Your agent
        can run {count === 1 ? "it" : "them"} with the access a chat has.{" "}
        <span className="text-muted-foreground">{verb} it only if you trust where it comes from.</span>
      </span>
    </p>
  );
}
