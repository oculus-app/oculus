import { useEffect, useMemo, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";

import {
  SKILL_SECTIONS,
  agentNotes,
  skillSections,
  skillSectionsWithRows,
  skillSourceLabel,
  skillTotal,
  type Extras,
  type SkillSectionId,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import { SkillDialog, type SkillDialogSkill } from "./SkillDialog";
import { AgentNotes, GroupHeader, RefreshError, SKILL_COLS } from "./parts";
import { PluginRow, SkillRow } from "./SkillRows";

export type SkillScope = "all" | SkillSectionId;

/**
 * Every skill and plugin the installed agents load, in the groups Oculus,
 * Installed, Personal and Plugins. A skill with a folder opens read-only in
 * `SkillDialog`; a plugin opens in place on its skills. The count is every
 * skill, a plugin counting as its skills.
 */
export function SkillsTab({
  extras,
  loading,
  error,
  onReload,
  initialScope = "all",
  initialOpenPlugins,
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  initialScope?: SkillScope;
  initialOpenPlugins?: readonly string[];
}) {
  const [scope, setScope] = useState<SkillScope>(initialScope);
  const [query, setQuery] = useState("");
  // A plugin's own open state; unset, it opens while a query matches only its skills.
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(
    () => new Map((initialOpenPlugins ?? []).map((name) => [name, true])),
  );
  const [dialogSkill, setDialogSkill] = useState<SkillDialogSkill | null>(null);

  const total = skillTotal(extras);
  const present = useMemo(() => skillSectionsWithRows(extras), [extras]);
  const activeScope: SkillScope = scope !== "all" && !present.includes(scope) ? "all" : scope;

  const pills = useMemo(
    () => [
      { value: "all" as const, label: "All" },
      ...SKILL_SECTIONS.filter((s) => present.includes(s.id)).map((s) => ({ value: s.id, label: s.label })),
    ],
    [present],
  );

  const trimmed = query.trim();
  const sections = useMemo(() => skillSections(extras, activeScope, query), [extras, activeScope, query]);
  const notes = useMemo(() => agentNotes(extras.agents), [extras.agents]);

  // A new query decides afresh which plugins open on their matching skills.
  useEffect(() => {
    if (trimmed) setOpened(new Map());
  }, [trimmed]);

  const empty =
    extras.skills.length === 0 && extras.plugins.length === 0 ? (
      <TableEmpty message="No skills yet. Oculus writes its own into your library at the first sync." />
    ) : sections.length === 0 && trimmed ? (
      <TableEmpty message={`No skill matches “${trimmed}”.`}>
        <Button variant="outline" size="sm" onClick={() => setQuery("")}>
          Clear search
        </Button>
      </TableEmpty>
    ) : null;

  return (
    <>
      <div className="settings-actions flex min-h-12 shrink-0 items-center gap-3 px-5 py-2">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={total ? `Search ${total} skills` : "Search skills"}
          disabled={total === 0}
        />
        {present.length > 1 && <PillTabs tabs={pills} value={activeScope} onChange={setScope} />}
        <span className="flex-1" />
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {total} {total === 1 ? "skill" : "skills"}
        </span>
        <IconAction label="Refresh" disabled={loading} onClick={onReload}>
          <ArrowClockwise size={13} className={cn(loading && "animate-spin")} />
        </IconAction>
      </div>

      {error && <RefreshError error={error} onRetry={onReload} />}

      <div className="min-h-0 flex-1">
        <GridTable
          minWidth={520}
          cols={SKILL_COLS}
          empty={empty}
          header={<HeaderLabels labels={["Skill", "Source", "Agents"]} />}
        >
          {!empty &&
            sections.map((section) => (
              <section key={section.id} aria-label={section.label}>
                <GroupHeader label={section.label} note={section.note} count={section.count} />
                <div className="divide-y divide-border-subtle border-b border-border-subtle">
                  {section.skills.map((skill) => (
                    <SkillRow
                      key={`${skill.name}:${skill.path ?? "account"}`}
                      skill={skill}
                      onOpen={
                        skill.path == null
                          ? undefined
                          : () =>
                              setDialogSkill({
                                name: skill.name,
                                description: skill.description,
                                path: skill.path!,
                                source: skillSourceLabel(skill.group),
                                userInvocable: skill.userInvocable,
                              })
                      }
                    />
                  ))}
                  {section.plugins.map((match) => {
                    const name = match.plugin.name;
                    const open = opened.get(name) ?? (match.bySkill && trimmed !== "");
                    return (
                      <PluginRow
                        key={name}
                        match={match}
                        open={open}
                        onToggle={() => setOpened((prev) => new Map(prev).set(name, !open))}
                      />
                    );
                  })}
                </div>
              </section>
            ))}
          <AgentNotes notes={notes} />
        </GridTable>
      </div>

      <SkillDialog skill={dialogSkill} onOpenChange={(open) => !open && setDialogSkill(null)} />
    </>
  );
}
