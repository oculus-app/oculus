import { useEffect, useMemo, useState } from "react";
import { ArrowClockwise, Plus, PuzzlePiece } from "@phosphor-icons/react";

import {
  NO_FILTER,
  SKILL_SECTIONS,
  agentNotes,
  filterCount,
  groupAction,
  isOn,
  pluginSkillCount,
  setRow,
  setRows,
  skillSections,
  skillSectionsWithRows,
  skillPlugins,
  skillSourceLabel,
  skillTotal,
  skillsOn,
  takenSkillNames,
  allCurrent,
  type ExtraRow,
  type Extras,
  type PluginMatch,
  type SkillScope,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { useCollapsedGroups } from "@/hooks/shell/useCollapsedGroups";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import { SkillDialog, type SkillDialogSkill } from "./SkillDialog";
import { ExtrasFilterMenu } from "./ExtrasFilterMenu";
import { SKILL_GROUP_ICON } from "./glyphs";
import { useExtrasFilter } from "./useExtrasFilter";
import {
  AgentNotes,
  Group,
  GroupGlyph,
  GroupToggle,
  InlineError,
  LeadHeader,
  OnCount,
  SKILL_COLS,
  type Installs,
  type Switching,
} from "./parts";
import { AddSkillDialog } from "./add/AddSkillDialog";
import { UpdateDialog, type UpdateTarget } from "./update/UpdateDialog";
import { useUpdates } from "./update/useUpdates";
import { PluginSkillsRow } from "./PluginSkillsRow";
import { SkillRow } from "./SkillRows";

export type { SkillScope };

const FOLDED_KEY = "oculus-settings-skills-folded";

/**
 * Every skill the installed agents load, in the groups Oculus, Installed,
 * Personal and Plugins, each under a band that stays in view and folds. A
 * skill with a folder opens read-only in `SkillDialog`. Each row has a
 * switch for Oculus chats, and each group a "Turn all" for the rows it
 * shows. Plugins holds one row a plugin, opening in place on its skills;
 * they follow the plugin's switch, so the row ends in a button to that
 * plugin's row on the Plugins tab instead (`onPlugin`, with the plugin's
 * name). Search, the group pills and the Filter menu (on or off, by agent)
 * narrow the rows together.
 */
export function SkillsTab({
  extras,
  loading,
  error,
  onReload,
  switching,
  installs,
  onPlugin,
  initialScope = "all",
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  switching: Switching;
  installs: Installs;
  onPlugin: (name: string) => void;
  initialScope?: SkillScope;
}) {
  const [scope, setScope] = useState<SkillScope>(initialScope);
  const [query, setQuery] = useState("");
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
  const pills = useMemo((): { value: SkillScope; label: string }[] => {
    const present = skillSectionsWithRows(extras.skills);
    return [
      { value: "all", label: "All" },
      ...SKILL_SECTIONS.filter((s) => present.includes(s.id)).map((s) => ({ value: s.id, label: s.label })),
      ...(extras.plugins.some((p) => p.skills.length > 0) ? [{ value: "plugins" as const, label: PLUGINS_LABEL }] : []),
    ];
  }, [extras.skills, extras.plugins]);
  const activeScope: SkillScope = pills.some((p) => p.value === scope) ? scope : "all";

  const { off } = extras;
  const { filter, setFilter, narrow } = useExtrasFilter(off);
  const filtering = filterCount(filter) > 0;
  const { folded, setOpen } = useCollapsedGroups(FOLDED_KEY);
  const trimmed = query.trim();
  const sections = useMemo(
    () => skillSections(extras.skills, activeScope, query, narrow),
    [extras.skills, activeScope, query, narrow],
  );
  const plugins = useMemo(
    () => (activeScope === "all" || activeScope === "plugins" ? skillPlugins(extras, query, narrow) : []),
    [extras, activeScope, query, narrow],
  );
  const pluginOn = (m: PluginMatch) => isOn(off, { kind: "plugin", plugin: m.plugin });
  // A plugin's own open state; unset, it opens while a query matches only its skills.
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map());
  useEffect(() => {
    if (trimmed) setOpened(new Map());
  }, [trimmed]);
  const notes = useMemo(() => agentNotes(extras.agents), [extras.agents]);
  const installed = useMemo(() => extras.agents.filter((a) => a.installed).map((a) => a.provider), [extras.agents]);
  const opencode = installed.includes("opencode");
  const turn = (row: ExtraRow, on: boolean) => switching.setOff(setRow(off, row, on));

  const empty =
    total === 0 ? (
      <TableEmpty message="No skills yet. Oculus writes its own into your library at the first sync." />
    ) : sections.length + plugins.length > 0 ? null : trimmed ? (
      <TableEmpty message={`No skill matches “${trimmed}”${filtering ? " under these filters" : ""}.`}>
        <Button variant="outline" size="sm" onClick={() => setQuery("")}>
          Clear search
        </Button>
      </TableEmpty>
    ) : (
      <TableEmpty message="No skill matches these filters.">
        <Button variant="outline" size="sm" onClick={() => setFilter(NO_FILTER)}>
          Clear filters
        </Button>
      </TableEmpty>
    );

  return (
    <>
      <div className="settings-actions flex min-h-12 shrink-0 items-center gap-3 px-5 py-2">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={total ? `Search ${total} skills` : "Search skills"}
          disabled={total === 0}
        />
        {pills.length > 2 && <PillTabs tabs={pills} value={activeScope} onChange={setScope} />}
        <ExtrasFilterMenu filter={filter} onChange={setFilter} agents={installed} />
        <span className="flex-1" />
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
          header={
            <>
              <LeadHeader label="Skill" changed={switching.changed} opencode={opencode} />
              <HeaderLabels labels={["Agents"]} />
              {total > 0 && <OnCount on={skillsOn(extras)} total={total} />}
            </>
          }
          stickyGroups
        >
          {!empty &&
            sections.map((section) => (
              <Group
                key={section.id}
                label={section.label}
                note={section.note}
                count={section.skills.length}
                on={section.skills.filter((skill) => isOn(off, { kind: "skill", skill })).length}
                icon={<GroupGlyph icon={SKILL_GROUP_ICON[section.id]} />}
                open={!folded.has(section.id)}
                onToggle={() => setOpen(section.id, folded.has(section.id))}
                action={(() => {
                  const rows = section.skills.map((skill): ExtraRow => ({ kind: "skill", skill }));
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
              >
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
              </Group>
            ))}
          {!empty && plugins.length > 0 && (
            <Group
              label={PLUGINS_LABEL}
              note="Switched with their plugin"
              count={pluginSkillCount(plugins)}
              on={pluginSkillCount(plugins.filter(pluginOn))}
              icon={<GroupGlyph icon={PuzzlePiece} />}
              open={!folded.has("plugins")}
              onToggle={() => setOpen("plugins", folded.has("plugins"))}
            >
              {plugins.map((match) => {
                const name = match.plugin.name;
                const open = opened.get(name) ?? (match.byPart && trimmed !== "");
                return (
                  <PluginSkillsRow
                    key={name}
                    match={match}
                    open={open}
                    onToggle={() => setOpened((prev) => new Map(prev).set(name, !open))}
                    on={pluginOn(match)}
                    onPlugin={() => onPlugin(name)}
                  />
                );
              })}
            </Group>
          )}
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

/** The group of skills plugins bring, on its band and its pill. */
const PLUGINS_LABEL = "Plugins";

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
