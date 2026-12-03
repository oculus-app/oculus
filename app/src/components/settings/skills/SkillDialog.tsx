import { useEffect, useState } from "react";
import { FolderOpen } from "@phosphor-icons/react";
import { FilePreview } from "@/components/files/preview/FilePreview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { REVEAL_LABEL, revealPreview } from "@/lib/files/preview";
import { SKILL_SOURCE_LABEL, skillFiles, type Skill, type SkillFile } from "@/lib/harness/skills";
import { cn } from "@/lib/utils";

/**
 * One skill, read-only: its files down the side (`SKILL.md` first) and the
 * picked one in `FilePreview`, read through `harness_skill_read`, which only
 * opens files inside an installed skill's folder. Nothing here edits a skill:
 * Oculus's are rewritten by every sync, and a student's are theirs to edit
 * where they keep them.
 */
export function SkillDialog({ skill, onOpenChange }: { skill: Skill | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={skill != null} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(85vh,760px)] flex-col gap-0 p-0 sm:max-w-5xl">
        {skill && <SkillBody key={skill.path} skill={skill} />}
      </DialogContent>
    </Dialog>
  );
}

function SkillBody({ skill }: { skill: Skill }) {
  const [files, setFiles] = useState<SkillFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string>(skill.path);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    skillFiles(skill.path).then(
      (list) => live && setFiles(list),
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [skill.path]);

  const current = files?.find((f) => f.path === picked) ?? files?.[0] ?? null;

  return (
    <>
      <header className="flex items-start gap-3 border-b border-border-subtle py-4 pr-12 pl-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="truncate">{skill.name}</DialogTitle>
            <Badge variant="secondary">{SKILL_SOURCE_LABEL[skill.source]}</Badge>
            {!skill.userInvocable && <Badge variant="secondary">Hidden from /</Badge>}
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
            revealPreview({ kind: "skill", path: current?.path ?? skill.path }).catch((e) => setProblem(String(e)));
          }}
        >
          <FolderOpen size={14} /> {REVEAL_LABEL}
        </Button>
      </header>

      {error ? (
        <p role="alert" className="px-5 py-4 text-[13px] text-destructive">
          Couldn't list this skill's files: {error}
        </p>
      ) : files == null ? (
        <LoadingFill />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {files.length > 1 && (
            <nav
              aria-label="Files in this skill"
              className="flex shrink-0 gap-1 overflow-x-auto border-b border-border-subtle p-2 sm:w-56 sm:flex-col sm:overflow-y-auto sm:border-r sm:border-b-0"
            >
              {files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setPicked(f.path)}
                  aria-current={f.path === current?.path ? "true" : undefined}
                  title={f.rel}
                  className={cn(
                    "shrink-0 truncate rounded-md px-2.5 py-1.5 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    f.path === current?.path ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {f.rel}
                </button>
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
      )}
    </>
  );
}
