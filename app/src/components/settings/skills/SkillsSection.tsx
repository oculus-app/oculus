import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowsClockwise, BookOpenText, CircleNotch, MagnifyingGlass } from "@phosphor-icons/react";
import { Section } from "@/components/settings/shared/section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonRows } from "@/components/ui/layout/PageParts";
import { installedSkills, searchSkills, type Skill, type SkillSource } from "@/lib/harness/skills";
import { SkillDialog } from "./SkillDialog";

/** Each group's section: its title (Settings search lands on it), what it is,
 *  and what to say when it has nothing. */
const GROUPS: { source: SkillSource; title: string; description: string; empty: string }[] = [
  {
    source: "oculus",
    title: "Oculus skills",
    description: "Written into the library by Oculus and kept up to date with each sync. Read-only.",
    empty: "No Oculus skills yet. They are written into the library with the first sync.",
  },
  {
    source: "personal",
    title: "Personal skills",
    description: "Your own, from ~/.claude/skills and ~/.agents/skills. Chat offers them too.",
    empty: "No personal skills. Add a folder holding a SKILL.md to ~/.claude/skills.",
  },
];

/**
 * Every skill a chat agent can use (`harness_skills`, the same scan the
 * composer's `/` menu reads), Oculus's and the student's, each opening
 * read-only in `SkillDialog`. A local scan of four folders: no network, no
 * model. Refresh reads them again, for a skill added from a terminal.
 */
export function SkillsSection() {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Skill | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    installedSkills()
      .then(setSkills)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const shown = useMemo(() => (skills ? searchSkills(skills, query) : null), [skills, query]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 space-y-1.5">
          <Label htmlFor="skills-search" className="text-xs text-muted-foreground">
            Search skills
          </Label>
          <div className="relative">
            <MagnifyingGlass size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="skills-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name or description"
              className="h-8 pl-8 text-[13px]"
            />
          </div>
        </div>
        <Button variant="outline" onClick={load} disabled={loading} aria-busy={loading}>
          {loading ? <CircleNotch size={14} className="animate-spin" /> : <ArrowsClockwise size={14} />}
          {loading ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span>Couldn't read the skills: {error}</span>
            <Button variant="outline" size="xs" onClick={load}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        GROUPS.map((group) => {
          const rows = shown?.filter((s) => s.source === group.source) ?? null;
          return (
            <Section key={group.source} title={group.title} description={group.description}>
              {rows == null ? (
                <SkeletonRows count={3} rowClassName="h-12" />
              ) : rows.length === 0 ? (
                <p className="py-2 text-[13px] text-muted-foreground">{query.trim() ? "No matching skills." : group.empty}</p>
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {rows.map((skill) => (
                    <li key={skill.path}>
                      <SkillRow skill={skill} onOpen={() => setOpen(skill)} />
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          );
        })
      )}

      <SkillDialog skill={open} onOpenChange={(next) => !next && setOpen(null)} />
    </div>
  );
}

function SkillRow({ skill, onOpen }: { skill: Skill; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-12 w-full items-start gap-3 rounded-md px-2 py-2.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <BookOpenText size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-foreground">{skill.name}</span>
          {!skill.userInvocable && (
            <Badge variant="secondary" title="Its SKILL.md says user-invocable: false, so the / menu leaves it out">
              Hidden from /
            </Badge>
          )}
        </span>
        <span className="mt-0.5 line-clamp-2 block text-[13px] text-muted-foreground">
          {skill.description || "No description."}
        </span>
      </span>
    </button>
  );
}
