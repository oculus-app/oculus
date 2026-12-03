import { firstSentence, sourceLabel, type ReviewSkill, type SkillReview } from "@/lib/harness/extras";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Why a skill cannot install under its own name, said on its row. */
export const CLASH_NOTE: Record<NonNullable<ReviewSkill["clash"]>, string> = {
  installed: "already installed",
  oculus: "an Oculus skill has this name",
  personal: "one of your skills has this name",
  plugin: "a plugin's skill has this name",
};

/** A repository with several skills: a tick each, before any is reviewed.
 *  A row whose name is taken says so; picked, it is installed under another
 *  name the review asks for. */
export function PickStep({
  review,
  picked,
  onToggle,
  onBack,
  onReview,
}: {
  review: SkillReview;
  picked: ReadonlySet<string>;
  onToggle: (name: string, on: boolean) => void;
  onBack: () => void;
  onReview: () => void;
}) {
  const n = picked.size;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Choose skills</DialogTitle>
        <DialogDescription>
          {sourceLabel(review.source)} has <span className="tabular-nums">{review.skills.length}</span> skills. You
          review each one before it is installed.
        </DialogDescription>
      </DialogHeader>
      <ul className="-mx-1 max-h-80 divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle">
        {review.skills.map((skill) => {
          const id = `pick-${skill.name}`;
          return (
            <li key={skill.name}>
              <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-surface/60">
                <Checkbox
                  id={id}
                  className="mt-px"
                  checked={picked.has(skill.name)}
                  onCheckedChange={(on) => onToggle(skill.name, on === true)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-foreground">
                    <span className="truncate">{skill.name}</span>
                    {skill.clash && (
                      <span className="shrink-0 text-[11px] text-muted-foreground">· {CLASH_NOTE[skill.clash]}</span>
                    )}
                  </span>
                  <span className="line-clamp-2 text-[11px] text-muted-foreground">{firstSentence(skill.description)}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <DialogFooter>
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button onClick={onReview} disabled={n === 0} className="tabular-nums">
          {`Review ${n} ${n === 1 ? "skill" : "skills"}`}
        </Button>
      </DialogFooter>
    </>
  );
}
