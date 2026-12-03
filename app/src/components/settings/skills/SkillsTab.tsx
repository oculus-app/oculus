import { useEffect, useMemo, useState } from "react";
import { ArrowClockwise, Plus } from "@phosphor-icons/react";

import {
  SKILL_SECTIONS,
  agentNotes,
  groupAction,
  isOn,
  setRow,
  setRows,
  skillSections,
  skillSectionsWithRows,
  skillSourceLabel,
  skillTotal,
  skillsOn,
  takenSkillNames,
  allCurrent,
  type ExtraRow,
  type Extras,
  type SkillSection,
  type SkillSectionId,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import { SkillDialog, type SkillDialogSkill } from "./SkillDialog";
import {
  AgentNotes,
  AppliesNote,
  GroupHeader,
  GroupToggle,
  InlineError,
  OnCount,
  SKILL_COLS,
  type Installs,
  type Switching,
} from "./parts";
import { AddSkillDialog } from "./add/AddSkillDialog";
import { UpdateDialog, type UpdateTarget } from "./update/UpdateDialog";
import { useUpdates } from "./update/useUpdates";
import { PluginRow, SkillRow } from "./SkillRows";

export type SkillScope = "all" | SkillSectionId;

/**
 * Every skill and plugin the installed agents load, in the groups Oculus,
 * Installed, Personal and Plugins. A skill with a folder opens read-only in
 * `SkillDialog`; a plugin opens in place on its skills. Each row has a
 * switch for Oculus chats, and each group a "Turn all" for the rows it shows.
 * The count is the skills on of every skill, a plugin counting as its skills.
 */
export function SkillsTab({
  extras,
  loading,
  error,
  onReload,
  switching,
  installs,
  initialScope = "all",
  initialOpenPlugins,
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  switching: Switching;
  installs: Installs;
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
  const [adding, setAdding] = useState(false);
  const updates = useUpdates();
  const [updating, setUpdating] = useState<UpdateTarget | null>(null);

  // An update's staged version is used once; a discarded one is checked for again.
  const openUpdate = async (name: string, source: string) => {
    let u = updates.updates?.get(name);
    if (!u?.reviewId) u = (await updates.check())?.get(name);
    if (u?.status === "available" && u.reviewId) setUpdating({ name, reviewId: u.reviewId, source });
  };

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
  const opencode = extras.agents.some((a) => a.provider === "opencode" && a.installed);
  const { off } = extras;
  const turn = (row: ExtraRow, on: boolean) => switching.setOff(setRow(off, row, on));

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
        {switching.changed && <AppliesNote opencode={opencode} />}
        <OnCount on={skillsOn(extras)} total={total} />
        <IconAction label="Refresh" disabled={loading} onClick={onReload}>
          <ArrowClockwise size={13} className={cn(loading && "animate-spin")} />
        </IconAction>
        <Button size="sm" onClick={() => setAdding(true)}>
          <Plus weight="bold" />
          Add skill
        </Button>
      </div>

      {switching.writeError && <InlineError message={`Couldn’t save that switch: ${switching.writeError}`} />}
      {updates.error && (
        <InlineError message={`Couldn’t check for updates: ${updates.error}`} onRetry={() => void updates.check()} />
      )}
      {error && <InlineError message={`Couldn’t refresh: ${error}`} onRetry={onReload} />}

      <div className="min-h-0 flex-1">
        <GridTable
          minWidth={520}
          cols={SKILL_COLS}
          empty={empty}
          header={<HeaderLabels labels={["Skill", "Source", "Agents", ""]} />}
        >
          {!empty &&
            sections.map((section) => (
              <section key={section.id} aria-label={section.label}>
                <GroupHeader
                  label={section.label}
                  note={section.note}
                  count={section.count}
                  action={(() => {
                    const rows = sectionRows(section);
                    const action = groupAction(off, rows);
                    return (
                      <>
                        {section.id === "installed" && (
                          <UpdatesAction
                            checking={updates.checking}
                            current={updates.updates != null && allCurrent([...updates.updates.values()])}
                            onCheck={() => void updates.check()}
                          />
                        )}
                        {action && (
                          <GroupToggle
                            group={section.label}
                            turn={action}
                            onTurn={() => switching.setOff(setRows(off, rows, action === "on"))}
                          />
                        )}
                      </>
                    );
                  })()}
                />
                <div className="divide-y divide-border-subtle border-b border-border-subtle">
                  {section.skills.map((skill) => (
                    <SkillRow
                      key={`${skill.name}:${skill.path ?? "account"}`}
                      skill={skill}
                      on={isOn(off, { kind: "skill", skill })}
                      onSwitch={(on) => turn({ kind: "skill", skill }, on)}
                      onRemove={skill.group === "installed" ? installs.remove : undefined}
                      update={updates.updates?.get(skill.name) ?? null}
                      onUpdate={
                        skill.installed
                          ? () => void openUpdate(skill.name, skill.installed!.source)
                          : undefined
                      }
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
                        on={isOn(off, { kind: "plugin", plugin: match.plugin })}
                        onSwitch={(on) => turn({ kind: "plugin", plugin: match.plugin }, on)}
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
      <UpdateDialog
        target={updating}
        onClose={(updated) => {
          if (updating) updates.settle(updating.name, updated);
          setUpdating(null);
        }}
        onUpdated={installs.take}
      />
      <AddSkillDialog
        open={adding}
        onOpenChange={setAdding}
        taken={takenSkillNames(extras)}
        onInstalled={installs.take}
      />
    </>
  );
}

/** The rows a group shows, as switches. */
function sectionRows(section: SkillSection): ExtraRow[] {
  return [
    ...section.skills.map((skill): ExtraRow => ({ kind: "skill", skill })),
    ...section.plugins.map((m): ExtraRow => ({ kind: "plugin", plugin: m.plugin })),
  ];
}

/** The Installed header's check: a quiet text button, "Checking…" while it
 *  runs, "Up to date" once every installed skill is current. */
function UpdatesAction({ checking, current, onCheck }: { checking: boolean; current: boolean; onCheck: () => void }) {
  if (checking) return <span className="shrink-0 text-[11px] text-muted-foreground">Checking…</span>;
  if (current) return <span className="shrink-0 text-[11px] text-muted-foreground">Up to date</span>;
  return (
    <button
      type="button"
      onClick={onCheck}
      className="shrink-0 cursor-pointer rounded-sm text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      Check for updates
    </button>
  );
}
