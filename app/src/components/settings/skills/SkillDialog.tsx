import { useEffect, useState } from "react";
import { FolderOpen } from "@phosphor-icons/react";
import { FilePreview } from "@/components/files/preview/FilePreview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { REVEAL_LABEL, revealPreview } from "@/lib/files/preview";
import { skillFiles, type SkillFile } from "@/lib/harness/skills";
import { fileSize, type FileChangeKind } from "@/lib/harness/extras";
import { cn } from "@/lib/utils";

/** What a row hands the dialog. */
export interface SkillDialogSkill {
  name: string;
  /** The whole description. */
  description: string;
  /** Its `SKILL.md`, absolute. */
  path: string;
  /** The row's source badge ("Oculus", "Personal"). */
  source: string;
  userInvocable?: boolean;
}

/**
 * One skill, read-only: its whole description over `SkillFiles`. Nothing here
 * edits a skill: Oculus's are rewritten by every sync, and a student's are
 * theirs to edit where they keep them.
 */
export function SkillDialog({
  skill,
  onOpenChange,
}: {
  skill: SkillDialogSkill | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={skill != null} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(85vh,760px)] flex-col gap-0 p-0 sm:max-w-5xl">
        {skill && <SkillBody key={skill.path} skill={skill} />}
      </DialogContent>
    </Dialog>
  );
}

function SkillBody({ skill }: { skill: SkillDialogSkill }) {
  const [picked, setPicked] = useState(skill.path);
  const [problem, setProblem] = useState<string | null>(null);

  return (
    <>
      <header className="flex items-start gap-3 border-b border-border-subtle py-4 pr-12 pl-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="truncate">{skill.name}</DialogTitle>
            <Badge variant="secondary">{skill.source}</Badge>
            {skill.userInvocable === false && <Badge variant="secondary">Hidden from /</Badge>}
          </div>
          <DialogDescription className="mt-1 line-clamp-3">{skill.description || "No description."}</DialogDescription>
          {problem && (
            <p role="alert" className="mt-1 text-[13px] text-destructive">
              {problem}
            </p>
          )}
        </div>
        <Button
          variant="outline"
          className="shrink-0"
          onClick={() => {
            setProblem(null);
            revealPreview({ kind: "skill", path: picked }).catch((e) => setProblem(String(e)));
          }}
        >
          <FolderOpen size={14} /> {REVEAL_LABEL}
        </Button>
      </header>
      <SkillFiles skillPath={skill.path} picked={picked} onPick={setPicked} />
    </>
  );
}

/**
 * A skill's files down the side (`SKILL.md` first) and the picked one in
 * `FilePreview`: markdown rendered, code highlighted, read through
 * `harness_skill_read`, which only opens files inside a listed skill's folder.
 * Fills its parent's height, so any dialog can mount it under its own header.
 * Add skill's review marks each script and shows sizes; an update's review
 * also tags each changed file and lists removed ones, which cannot open.
 */
export function SkillFiles({
  skillPath,
  picked,
  onPick,
  scripts,
  sizes = false,
  changes,
  removed,
}: {
  /** The skill's `SKILL.md`. */
  skillPath: string;
  /** The file shown; the first one listed when it isn't in the skill. */
  picked: string;
  onPick: (path: string) => void;
  /** Files, by `rel`, marked "Script" in the list. */
  scripts?: ReadonlySet<string>;
  /** Each file's size beside its name. */
  sizes?: boolean;
  /** Added or changed files, by `rel`, tagged in the list. */
  changes?: ReadonlyMap<string, FileChangeKind>;
  /** Files the skill no longer has, listed after the rest. */
  removed?: readonly string[];
}) {
  const [files, setFiles] = useState<SkillFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setFiles(null);
    setError(null);
    skillFiles(skillPath).then(
      (list) => live && setFiles(list),
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [skillPath]);

  const current = files?.find((f) => f.path === picked) ?? files?.[0] ?? null;

  if (error) {
    return (
      <p role="alert" className="px-5 py-4 text-[13px] text-destructive">
        Couldn't list this skill's files: {error}
      </p>
    );
  }
  if (files == null) return <LoadingFill />;
  return (
    <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
      {(files.length > 1 || sizes) && (
        <nav
          aria-label="Files in this skill"
          className={cn(
            "flex shrink-0 gap-1 overflow-x-auto border-b border-border-subtle p-2 sm:flex-col sm:overflow-y-auto sm:border-r sm:border-b-0",
            changes ? "sm:w-80" : sizes ? "sm:w-72" : "sm:w-56",
          )}
        >
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => onPick(f.path)}
              aria-current={f.path === current?.path ? "true" : undefined}
              title={f.rel}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                f.path === current?.path ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{f.rel}</span>
              {changes?.get(f.rel) && <ChangeTag change={changes.get(f.rel)!} />}
              {scripts?.has(f.rel) && (
                <Badge variant="warning" className="text-[10.5px]">
                  Script
                </Badge>
              )}
              {sizes && (
                <span className="shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums">{fileSize(f.size)}</span>
              )}
            </button>
          ))}
          {removed?.map((rel) => (
            <div
              key={`removed:${rel}`}
              title={`${rel} is removed in the new version`}
              className="flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-[13px] text-muted-foreground"
            >
              <span className="min-w-0 flex-1 truncate line-through">{rel}</span>
              <ChangeTag change="removed" />
            </div>
          ))}
        </nav>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {current ? (
          <FilePreview key={current.path} source={{ kind: "skill", path: current.path }} name={current.rel.split("/").pop() ?? current.rel} />
        ) : (
          <p className="px-5 py-4 text-[13px] text-muted-foreground">This skill has no files.</p>
        )}
      </div>
    </div>
  );
}

const CHANGE_TAG: Record<FileChangeKind, { label: string; variant: "success" | "default" | "destructive" }> = {
  added: { label: "Added", variant: "success" },
  changed: { label: "Changed", variant: "default" },
  removed: { label: "Removed", variant: "destructive" },
};

function ChangeTag({ change }: { change: FileChangeKind }) {
  const tag = CHANGE_TAG[change];
  return (
    <Badge variant={tag.variant} className="text-[10.5px]">
      {tag.label}
    </Badge>
  );
}
