import { useMemo, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";

import {
  NO_FILTER,
  agentNotes,
  filterCount,
  groupAction,
  ignoresHint,
  isOn,
  serverRuns,
  serverSections,
  serverSetUpIn,
  serversOn,
  setRow,
  setRows,
  type ExtraRow,
  type ExtraServer,
  type Extras,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { useCollapsedGroups } from "@/hooks/shell/useCollapsedGroups";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import { ExtrasFilterMenu } from "./ExtrasFilterMenu";
import { SERVER_GROUP_ICON, SET_UP_ICON } from "./glyphs";
import { useExtrasFilter } from "./useExtrasFilter";
import {
  AgentMarks,
  AgentNotes,
  Group,
  GroupGlyph,
  GroupToggle,
  InlineError,
  LastChatBadge,
  LeadHeader,
  OnCount,
  PluginJump,
  RowHint,
  RowSwitch,
  SERVER_COLS,
  ServerGlyph,
  type Switching,
} from "./parts";

const FOLDED_KEY = "oculus-settings-servers-folded";

/**
 * Every MCP server the installed agents load, grouped by where it is set
 * up: an agent's own config, a plugin, or the student's Claude account, each
 * under a band that stays in view and folds. A row leads with its site's own
 * icon, else how it runs (a terminal for a local command, a globe for a
 * remote host), and says the command's name or the host, nothing more, and
 * what the last chat that reported its servers said about it. A plugin's
 * server follows its plugin's switch, so its row ends in a button to that
 * plugin's row on the Plugins tab instead (`onPlugin`, with the plugin's
 * name). Search and the Filter menu (on or off, agent, how it runs, last
 * chat) narrow the rows together.
 */
export function ServersTab({
  extras,
  loading,
  error,
  onReload,
  switching,
  onPlugin,
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  switching: Switching;
  onPlugin: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const total = extras.servers.length;
  const { off } = extras;
  const { filter, setFilter, narrow } = useExtrasFilter(off);
  const filtering = filterCount(filter) > 0;
  const { folded, setOpen } = useCollapsedGroups(FOLDED_KEY);
  const sections = useMemo(() => serverSections(extras.servers, query, narrow), [extras.servers, query, narrow]);
  const trimmed = query.trim();
  const notes = useMemo(() => agentNotes(extras.agents), [extras.agents]);
  const installed = useMemo(() => extras.agents.filter((a) => a.installed).map((a) => a.provider), [extras.agents]);
  const opencode = installed.includes("opencode");
  const rowOf = (server: ExtraServer): ExtraRow => ({ kind: "server", server });

  const empty =
    total === 0 ? (
      <TableEmpty message="None of your agents has an MCP server set up. Servers you add in Claude Code, Codex, opencode or Antigravity appear here." />
    ) : sections.length > 0 ? null : trimmed ? (
      <TableEmpty message={`No server matches “${trimmed}”${filtering ? " under these filters" : ""}.`}>
        <Button variant="outline" size="sm" onClick={() => setQuery("")}>
          Clear search
        </Button>
      </TableEmpty>
    ) : (
      <TableEmpty message="No server matches these filters.">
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
          placeholder={total ? `Search ${total} servers` : "Search servers"}
          disabled={total === 0}
        />
        {total > 0 && <ExtrasFilterMenu filter={filter} onChange={setFilter} agents={installed} servers />}
        <span className="flex-1" />
        <IconAction label="Refresh" disabled={loading} onClick={onReload}>
          <ArrowClockwise size={13} className={cn(loading && "animate-spin")} />
        </IconAction>
      </div>

      {switching.writeError && <InlineError message={`Couldn’t save that switch: ${switching.writeError}`} />}
      {error && <InlineError message={`Couldn’t refresh: ${error}`} onRetry={onReload} />}

      <div className="min-h-0 flex-1">
        <GridTable
          minWidth={800}
          cols={SERVER_COLS}
          empty={empty}
          header={
            <>
              <LeadHeader label="Server" changed={switching.changed} opencode={opencode} />
              <HeaderLabels labels={["Set up in", "Last chat", "Agents"]} />
              {total > 0 && <OnCount on={serversOn(extras)} total={total} />}
            </>
          }
          stickyGroups
        >
          {!empty && (
            <>
              {sections.map((section) => {
                const rows = section.servers.map(rowOf);
                const action = groupAction(off, rows);
                const SetUpGlyph = SET_UP_ICON[section.id];
                return (
                  <Group
                    key={section.id}
                    label={section.label}
                    note={section.note}
                    count={section.servers.length}
                    on={rows.filter((row) => isOn(off, row)).length}
                    icon={<GroupGlyph icon={SERVER_GROUP_ICON[section.id]} />}
                    open={!folded.has(section.id)}
                    onToggle={() => setOpen(section.id, folded.has(section.id))}
                    action={
                      action && (
                        <GroupToggle
                          group={section.label}
                          turn={action}
                          onTurn={() => switching.setOff(setRows(off, rows, action === "on"))}
                        />
                      )
                    }
                  >
                    {section.servers.map((server) => {
                      const on = isOn(off, rowOf(server));
                      const setUpIn = serverSetUpIn(server, extras.plugins);
                      const ignores = on ? null : ignoresHint(server.ignoresSwitch);
                      return (
                        <div key={server.id} className={cn(SERVER_COLS, "py-2")}>
                          <div className="flex min-w-0 items-start gap-2.5">
                            <ServerGlyph server={server} on={on} />
                            <div className="min-w-0">
                              <div className="flex min-w-0 items-center gap-1.5 text-xs">
                                <span
                                  className={cn(
                                    "max-w-full shrink-0 truncate",
                                    on ? "font-medium text-foreground" : "text-muted-foreground",
                                  )}
                                >
                                  {server.label}
                                </span>
                                {ignores && <RowHint>{ignores}</RowHint>}
                              </div>
                              <div className="truncate text-[11px] text-muted-foreground">{serverRuns(server)}</div>
                            </div>
                          </div>
                          <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                            <SetUpGlyph size={12} aria-hidden className="shrink-0" />
                            <span className="truncate">{setUpIn}</span>
                          </span>
                          <div>
                            <LastChatBadge value={server.lastChat} />
                          </div>
                          <AgentMarks agents={server.agents} />
                          <div className="justify-self-end">
                            {server.group === "plugin" && server.plugin ? (
                              <PluginJump
                                label={extras.plugins.find((p) => p.name === server.plugin)?.label ?? server.plugin}
                                onOpen={() => onPlugin(server.plugin!)}
                              />
                            ) : (
                              <RowSwitch
                                name={server.label}
                                on={on}
                                onChange={(next) => switching.setOff(setRow(off, rowOf(server), next))}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </Group>
                );
              })}
              <p
                className={cn(
                  "px-5 text-xs text-muted-foreground",
                  notes.length > 0 ? "pt-3" : "py-3",
                )}
              >
                Add or sign in to a server in the agent that owns it.
              </p>
            </>
          )}
          <AgentNotes notes={notes} />
        </GridTable>
      </div>
    </>
  );
}
