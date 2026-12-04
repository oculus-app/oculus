import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";

import {
  NO_FILTER,
  agentNotes,
  filterCount,
  groupAction,
  isOn,
  pluginMatches,
  pluginsOn,
  setRow,
  setRows,
  type ExtraRow,
  type Extras,
} from "@/lib/harness/extras";
import { centreInScroller } from "@/lib/ui/scrollWithin";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import { ExtrasFilterMenu } from "./ExtrasFilterMenu";
import { PluginRow } from "./PluginRow";
import { useExtrasFilter } from "./useExtrasFilter";
import { AgentNotes, GroupToggle, InlineError, LeadHeader, OnCount, SKILL_COLS, type Switching } from "./parts";

/**
 * Every plugin the installed agents load, one row each, opening in place on
 * the skills and the MCP servers it bundles. A plugin's switch is the only
 * one for what it brings, so those rows on the Skills and MCP servers tabs
 * point here: the tab then mounts with `reveal`, scrolls that plugin's row
 * to the middle, tints it for a moment and puts the keyboard on its switch.
 * Search matches a plugin's name, its skills and its servers, opening a row
 * on the parts that matched; the Filter menu narrows by on or off and by
 * agent.
 */
export function PluginsTab({
  extras,
  loading,
  error,
  onReload,
  switching,
  reveal,
  initialOpen,
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  switching: Switching;
  /** The plugin, by name, that a row on another tab pointed at. */
  reveal?: string | null;
  initialOpen?: readonly string[];
}) {
  const [query, setQuery] = useState("");
  const [revealed, setRevealed] = useState(reveal ?? null);
  const revealRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = revealRow.current;
    if (!row) return;
    centreInScroller(row);
    row.querySelector<HTMLElement>('[role="switch"]')?.focus({ preventScroll: true });
  }, []);
  // A plugin's own open state; unset, it opens while a query matches only its parts.
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(
    () => new Map((initialOpen ?? []).map((name) => [name, true])),
  );
  const { off } = extras;
  const { filter, setFilter, narrow } = useExtrasFilter(off);
  const filtering = filterCount(filter) > 0;
  const total = extras.plugins.length;
  const trimmed = query.trim();
  const matches = useMemo(() => pluginMatches(extras, query, narrow), [extras, query, narrow]);
  const notes = useMemo(() => agentNotes(extras.agents), [extras.agents]);
  const installed = useMemo(() => extras.agents.filter((a) => a.installed).map((a) => a.provider), [extras.agents]);
  const opencode = installed.includes("opencode");
  const rows = matches.map((m): ExtraRow => ({ kind: "plugin", plugin: m.plugin }));
  const action = groupAction(off, rows);

  // A new query decides afresh which plugins open on their matching parts.
  useEffect(() => {
    if (trimmed) setOpened(new Map());
  }, [trimmed]);

  const empty =
    total === 0 ? (
      <TableEmpty message="None of your agents has a plugin installed. Plugins you add in Claude Code or Codex appear here." />
    ) : matches.length > 0 ? null : trimmed ? (
      <TableEmpty message={`No plugin matches “${trimmed}”${filtering ? " under these filters" : ""}.`}>
        <Button variant="outline" size="sm" onClick={() => setQuery("")}>
          Clear search
        </Button>
      </TableEmpty>
    ) : (
      <TableEmpty message="No plugin matches these filters.">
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
          placeholder={total ? `Search ${total} plugins` : "Search plugins"}
          disabled={total === 0}
        />
        {total > 0 && <ExtrasFilterMenu filter={filter} onChange={setFilter} agents={installed} />}
        <span className="flex-1" />
        {action && (
          <GroupToggle
            group="Plugins"
            turn={action}
            onTurn={() => switching.setOff(setRows(off, rows, action === "on"))}
          />
        )}
        <IconAction label="Refresh" disabled={loading} onClick={onReload}>
          <ArrowClockwise size={13} className={cn(loading && "animate-spin")} />
        </IconAction>
      </div>

      {switching.writeError && <InlineError message={`Couldn’t save that switch: ${switching.writeError}`} />}
      {error && <InlineError message={`Couldn’t refresh: ${error}`} onRetry={onReload} />}

      <div className="min-h-0 flex-1">
        <GridTable
          minWidth={520}
          cols={SKILL_COLS}
          empty={empty}
          header={
            <>
              <LeadHeader label="Plugin" changed={switching.changed} opencode={opencode} />
              <HeaderLabels labels={["Agents"]} />
              {total > 0 && <OnCount on={pluginsOn(extras)} total={total} />}
            </>
          }
        >
          {!empty && (
            <div className="divide-y divide-border-subtle border-b border-border-subtle">
              {matches.map((match) => {
                const name = match.plugin.name;
                const open = opened.get(name) ?? (match.byPart && trimmed !== "");
                const row: ExtraRow = { kind: "plugin", plugin: match.plugin };
                return (
                  <PluginRow
                    key={name}
                    rowRef={name === reveal ? revealRow : undefined}
                    onRevealed={name === revealed ? () => setRevealed(null) : undefined}
                    match={match}
                    open={open}
                    onToggle={() => setOpened((prev) => new Map(prev).set(name, !open))}
                    on={isOn(off, row)}
                    onSwitch={(on) => switching.setOff(setRow(off, row, on))}
                  />
                );
              })}
            </div>
          )}
          <AgentNotes notes={notes} />
        </GridTable>
      </div>
    </>
  );
}
